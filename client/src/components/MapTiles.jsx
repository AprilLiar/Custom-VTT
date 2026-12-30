import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Fence, Lock, LockOpen, Shapes, Trash2, X } from 'lucide-react';
import { BORDER_STYLE, setBorderTool, useBorderTool } from '../lib/borderTool.js';
import { useControl } from '../lib/useControl.js';
import { socket } from '../socket.js';
import { DESTRUCTIBLE, TILES, TILE_BY_KEY, displayKinds, groupSquares, mergeInto, placeTile, squareKey } from '../lib/mapTiles.js';
import { MAX_LAYERS, quadCenter, quadSize, tileShapes } from '../lib/tileArt.js';
import { beginTileDrag, subscribeTileDrag } from '../lib/combatDrag.js';
import { getTileBrush, setTileBrush, useTileBrush } from '../lib/tileBrush.js';

// Map tiles on the Scene (decided, new) — the Combat map and Simple Combat
// lanes share everything here; each view only says where its squares are:
//   squareAt(clientX, clientY) → { col, row } | null   (null: off the board)
//   quadOf(col, row)           → [tl, tr, br, bl] in the view's own pixels | null
// Tiles sit ABOVE the grid / lane lines and BELOW every token or miniature.
// Everyone may place them (decided, as in the book's Free Placement); **moving
// and removing: only your own** (batch 5 — a square whose every tile you, or a
// character you control, placed), and the GM always. The stacking rules are
// client/src/lib/mapTiles.js's.

// **The obstacle lock (decided, batch 5; revised): personal**, kept on this
// device. While on, placed obstacles are a picture on the background: they
// can't be tapped or dragged, and a drag over one pans the camera. Placing new
// ones from the palette still works.
const LOCK_KEY = 'vtt.obstacleLock';
const lockSubs = new Set();
const readLock = () => {
  try {
    return window.localStorage.getItem(LOCK_KEY) === '1';
  } catch {
    return false;
  }
};
let locked = typeof window === 'undefined' ? false : readLock();
const setLocked = (v) => {
  locked = Boolean(v);
  try {
    window.localStorage.setItem(LOCK_KEY, locked ? '1' : '0');
  } catch {
    // Private mode: the lock lasts until the page reloads.
  }
  for (const fn of lockSubs) fn();
};
const useObstacleLock = () =>
  useSyncExternalStore(
    (fn) => (lockSubs.add(fn), () => lockSubs.delete(fn)),
    () => locked
  );

const DRAG_THRESHOLD = 5;
const HIGHLIGHT = 'rgba(250, 204, 21, 0.35)';

// One square's tiles, drawn into `quad`. `label` adds the names in the middle.
export function TileFrame({ quad, kinds, label = true, opacity = 1 }) {
  // **Up to three effects stacked (decided, new):** each its own nested frame
  // (the first at the square's edge, the next ones inside it) and its own name
  // line; more than three show the first three and "+N".
  const all = displayKinds(kinds).filter((k) => TILE_BY_KEY[k]);
  const shown = all.slice(0, MAX_LAYERS);
  const extra = all.length - shown.length;
  const { w, h } = quadSize(quad);
  const [cx, cy] = quadCenter(quad);
  const lines = shown.map((k) => TILE_BY_KEY[k]);
  const rows = lines.length + (extra > 0 ? 1 : 0);
  // Fits the square: the longest name within the innermost frame's width
  // (Rajdhani's capitals run about 0.55em each), and every line within its height.
  const inner = 1 - (shown.length - 1) * 0.17;
  const longest = Math.max(1, ...lines.map((t) => t.name.length));
  const font = Math.max(6, Math.min(14, (w * 0.85 * Math.max(0.7, inner)) / (longest * 0.55), (h * 0.6) / Math.max(1, rows)));
  return (
    <g opacity={opacity}>
      {shown.map((k, layer) =>
        tileShapes(k, quad, TILE_BY_KEY[k].color, layer).map((s, i) => (
          <path
            key={`${k}${i}`}
            d={s.d}
            fill={s.fill}
            stroke={s.stroke}
            strokeWidth={s.strokeWidth}
            strokeDasharray={s.dash}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={s.opacity}
          />
        ))
      )}
      {label &&
        [...lines.map((t) => [t.key, t.name, t.color]), ...(extra > 0 ? [['more', `+${extra}`, '#e4e4e7']] : [])].map(([key, text, color], i) => (
          <text
            key={key}
            x={cx}
            y={cy + (i - (rows - 1) / 2) * font * 1.05}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={font}
            fontWeight="700"
            fill={color}
            stroke="rgba(0,0,0,0.85)"
            strokeWidth={Math.max(2, font * 0.28)}
            paintOrder="stroke"
            style={{ fontFamily: 'Rajdhani, sans-serif', textTransform: 'uppercase', letterSpacing: '0.03em' }}
          >
            {text}
          </text>
        ))}
    </g>
  );
}

const pointsAttr = (quad) => quad.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

// Everything a view needs to show and edit its tiles: the drawn layer (an SVG
// of the view's size), and the popup. `rootRef` is the view's positioned root,
// whose top-left is (0, 0) of `quadOf`.
//
// **Many tiles stay cheap (performance, decided):** every stage update hands a
// new `tiles` array, so the squares are rebuilt only when the tiles' content
// changes, and each square is a memoized component that redraws only when its
// own kinds, corners or look change. A view whose squares are a plain scale +
// offset of fixed positions (the Combat map: zoom and pan) passes `baseQuadOf`
// (corners in its own unscaled pixels) and `frame` ({ scale, x, y }): the
// squares are drawn once in those pixels under one SVG transform, so zooming
// and panning change a single attribute instead of every tile's paths.
export function MapTileLayer({ active = true, mode, tiles, squareAt, quadOf, baseQuadOf = null, frame = null, width, height, rootRef, zIndex = 1 }) {
  const tilesKey = useMemo(() => JSON.stringify(tiles), [tiles]);
  // An unchanged square keeps its object, so its memoized drawing is skipped.
  const squareCache = useRef(new Map());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt by content, not by identity
  const squares = useMemo(() => {
    const next = new Map();
    const list = [...groupSquares(tiles).values()].map((sq) => {
      const key = `${squareKey(sq.col, sq.row)}|${JSON.stringify(sq)}`;
      const kept = squareCache.current.get(key) ?? sq;
      next.set(key, kept);
      return kept;
    });
    squareCache.current = next;
    return list;
  }, [tilesKey]);
  const [drag, setDrag] = useState(null); // { key, from, pointerId, startX, startY, x, y, moved }
  const [paletteDrag, setPaletteDrag] = useState(null); // { kind, x, y }
  const [popup, setPopup] = useState(null); // { col, row }
  // A move shows where it landed straight away; the next stage update clears it.
  const [pending, setPending] = useState(null);
  useEffect(() => setPending(null), [tilesKey]);
  const { controls } = useControl();
  const isLocked = useObstacleLock();
  // Movable: every tile of the square is yours (the GM: always), lock off.
  const movable = (sq) => !isLocked && (sq.by ?? []).every((b) => (b == null ? controls(null) : controls(b)));

  const latest = useRef({});
  latest.current = { squareAt, mode, active };

  // **The tile brush (decided):** with a tile selected in the palette, the
  // square under the pointer shows its ghost, and each left-click on the view
  // places one there (the click goes to the brush, not to a token or tile under
  // it). Listening on window in the capture phase gets the click first.
  const brush = useTileBrush();
  const [brushAt, setBrushAt] = useState(null); // { col, row }
  useEffect(() => {
    setBrushAt(null);
    if (!brush || !active) return undefined;
    const onView = (e) => {
      const root = rootRef?.current;
      if (!root || !root.contains(e.target)) return false;
      // Buttons, fields and dialogs drawn over the view keep their clicks.
      return !e.target.closest?.('button, input, textarea, select, a, [role="dialog"], [data-no-brush]');
    };
    const onMove = (e) => {
      const sq = onView(e) ? latest.current.squareAt(e.clientX, e.clientY) : null;
      setBrushAt((was) => (was?.col === sq?.col && was?.row === sq?.row ? was : sq));
    };
    // The click that follows a placement is the brush's too (no token selection).
    let placed = false;
    const onClick = (e) => {
      if (!placed) return;
      placed = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onDown = (e) => {
      placed = false;
      if (e.button !== 0 || !onView(e)) return;
      const sq = latest.current.squareAt(e.clientX, e.clientY);
      if (!sq) return;
      e.preventDefault();
      e.stopPropagation();
      placed = true;
      socket.emit('map_tile:place', { mode: latest.current.mode, col: sq.col, row: sq.row, kind: brush });
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('click', onClick, true);
    const root = rootRef?.current;
    const cursor = root?.style.cursor;
    if (root) root.style.cursor = 'copy';
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('click', onClick, true);
      if (root) root.style.cursor = cursor ?? '';
    };
  }, [brush, active, rootRef]);
  const brushQuad = brush && brushAt && !paletteDrag && !drag?.moved ? quadOf(brushAt.col, brushAt.row) : null;
  useEffect(
    () =>
      subscribeTileDrag((ev) => {
        // A hidden view (the Combat map kept mounted outside Combat) ignores drags.
        if (!latest.current.active) return;
        if (ev.type === 'move') setPaletteDrag({ kind: ev.item.kind, x: ev.x, y: ev.y });
        else {
          setPaletteDrag(null);
          if (ev.type !== 'drop') return;
          const sq = latest.current.squareAt(ev.x, ev.y);
          if (sq) socket.emit('map_tile:place', { mode: latest.current.mode, col: sq.col, row: sq.row, kind: ev.item.kind });
        }
      }),
    []
  );

  const shown = useMemo(() => {
    if (!pending) return squares;
    const map = new Map(squares.map((s) => [squareKey(s.col, s.row), { ...s }]));
    const moving = map.get(squareKey(pending.from.col, pending.from.row));
    if (!moving) return squares;
    map.delete(squareKey(pending.from.col, pending.from.row));
    if (pending.to) {
      const k = squareKey(pending.to.col, pending.to.row);
      const target = map.get(k) ?? { col: pending.to.col, row: pending.to.row, kinds: [] };
      map.set(k, { ...target, kinds: mergeInto(target.kinds, moving.kinds) });
    }
    return [...map.values()];
  }, [squares, pending]);

  const toLocal = (clientX, clientY) => {
    const r = rootRef.current?.getBoundingClientRect();
    return r ? [clientX - r.left, clientY - r.top] : [clientX, clientY];
  };

  const onDown = (e, sq) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from: { col: sq.col, row: sq.row }, kinds: sq.kinds, fixed: !movable(sq), pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false });
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Someone else's, or locked: it stays (a tap still opens its card).
    if (drag.fixed) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD;
    setDrag({ ...drag, x: e.clientX, y: e.clientY, moved });
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved) setPopup(drag.from);
    else {
      const to = squareAt(e.clientX, e.clientY);
      if (!to || to.col !== drag.from.col || to.row !== drag.from.row) {
        setPending({ from: drag.from, to });
        socket.emit('map_tile:move', { mode, from: drag.from, to });
        setPopup(null);
      }
    }
    setDrag(null);
  };

  // Stable handlers for the memoized squares (they call the latest ones).
  const live = useRef({});
  live.current = { onDown, onMove, onUp, cancel: () => setDrag(null) };
  const handlers = useMemo(
    () => ({
      down: (e, sq) => live.current.onDown(e, sq),
      move: (e) => live.current.onMove(e),
      up: (e) => live.current.onUp(e),
      cancel: () => live.current.cancel(),
    }),
    []
  );

  // Where a drop would land, and what is being carried.
  const carrying = drag?.moved ? { kinds: drag.kinds, x: drag.x, y: drag.y } : paletteDrag ? { kinds: [paletteDrag.kind], x: paletteDrag.x, y: paletteDrag.y } : null;
  const target = carrying ? squareAt(carrying.x, carrying.y) : null;
  const targetQuad = target ? quadOf(target.col, target.row) : null;
  const targetKinds = target ? shown.find((s) => s.col === target.col && s.row === target.row)?.kinds ?? [] : [];
  const preview = targetQuad
    ? drag?.moved
      ? mergeInto(targetKinds, carrying.kinds)
      : placeTile(targetKinds, carrying.kinds[0])
    : null;

  const popupSquare = popup ? shown.find((s) => s.col === popup.col && s.row === popup.row) : null;
  const popupQuad = popupSquare ? quadOf(popupSquare.col, popupSquare.row) : null;
  useEffect(() => {
    if (popup && !popupSquare) setPopup(null);
  }, [popup, popupSquare]);
  // Locking closes an open card and drops a drag in progress.
  useEffect(() => {
    if (!isLocked) return;
    setPopup(null);
    setDrag(null);
  }, [isLocked]);

  return (
    <>
      <svg className="pointer-events-none absolute left-0 top-0" width={width} height={height} style={{ zIndex }} aria-hidden>
        {targetQuad && <polygon points={pointsAttr(targetQuad)} fill={HIGHLIGHT} />}
        <g transform={frame ? `matrix(${frame.scale} 0 0 ${frame.scale} ${frame.x} ${frame.y})` : undefined}>
          {shown.map((sq) => {
            const quad = (baseQuadOf ?? quadOf)(sq.col, sq.row);
            if (!quad) return null;
            const lifted = Boolean(drag?.moved && drag.from.col === sq.col && drag.from.row === sq.row);
            const isTarget = target && target.col === sq.col && target.row === sq.row;
            return (
              <TileSquare
                key={squareKey(sq.col, sq.row)}
                sq={sq}
                qk={pointsAttr(quad)}
                opacity={lifted ? 0.3 : isTarget ? 0.35 : 1}
                lifted={lifted}
                locked={isLocked}
                handlers={handlers}
              />
            );
          })}
        </g>
        {targetQuad && preview && <TileFrame quad={targetQuad} kinds={preview} opacity={0.85} />}
        {brushQuad && (
          <g data-tile-brush-ghost={brush}>
            <TileFrame quad={brushQuad} kinds={brush === 'pit_trap' ? ['pit', 'trap'] : [brush]} opacity={0.5} />
          </g>
        )}
        {carrying && !targetQuad && (() => {
          const [x, y] = toLocal(carrying.x, carrying.y);
          const r = 22;
          const quad = [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
          return <TileFrame quad={quad} kinds={carrying.kinds} opacity={0.6} />;
        })()}
      </svg>
      {popupSquare && popupQuad && (
        <TileInfoPopup
          mode={mode}
          square={popupSquare}
          anchor={{ x: quadCenter(popupQuad)[0], top: Math.min(...popupQuad.map((p) => p[1])), bottom: Math.max(...popupQuad.map((p) => p[1])) }}
          bounds={{ width, height }}
          mine={(kind) => {
            const ks = kind === 'pit_trap' ? ['pit', 'trap'] : [kind];
            const src = tiles.filter((t) => t.col === popupSquare.col && t.row === popupSquare.row && ks.includes(t.kind));
            return src.every((t) => (t.by == null ? controls(null) : controls(t.by)));
          }}
          onClose={() => setPopup(null)}
        />
      )}
    </>
  );
}

// One placed square: its tiles' art and the hit area (the whole square).
// Memoized: `qk` is its corners as an SVG points string, so a re-render of the
// layer leaves it alone unless something about this square changed.
const TileSquare = memo(function TileSquare({ sq, qk, opacity, lifted, locked, handlers }) {
  const quad = useMemo(() => qk.split(' ').map((p) => p.split(',').map(Number)), [qk]);
  return (
    <g data-map-tile={squareKey(sq.col, sq.row)}>
      <TileFrame quad={quad} kinds={sq.kinds} opacity={opacity} />
      <polygon
        points={qk}
        fill="transparent"
        // **Locked (decided, revised): the obstacles are only a picture** —
        // the pointer goes through them, so a drag that starts on one
        // pans the camera and a tap reaches what is underneath.
        style={{ pointerEvents: locked ? 'none' : 'all', cursor: lifted ? 'grabbing' : 'pointer', touchAction: locked ? 'auto' : 'none' }}
        onPointerDown={(e) => handlers.down(e, sq)}
        onPointerMove={handlers.move}
        onPointerUp={handlers.up}
        onPointerCancel={handlers.cancel}
      >
        <title>{displayKinds(sq.kinds).map((k) => TILE_BY_KEY[k]?.name).join(' + ')}</title>
      </polygon>
    </g>
  );
});

// A placed square's tiles: each one's description, with Remove (and Destroy
// for a Wall or Rubble). Opens above the square, or below if there is no room.
function TileInfoPopup({ mode, square, anchor, bounds, mine, onClose }) {
  const ref = useRef(null);
  useOutsideClose(ref, onClose);
  const kinds = displayKinds(square.kinds);
  const W = 240;
  const left = Math.max(8, Math.min(bounds.width - W - 8, anchor.x - W / 2));
  const above = anchor.top > 200;
  const emit = (event, kind) => socket.emit(event, { mode, col: square.col, row: square.row, kind });
  return (
    <div
      ref={ref}
      className="pointer-events-auto absolute space-y-2 panel-cut-sm border border-zinc-700 bg-zinc-950/95 p-2 shadow-xl"
      style={{ left, width: W, zIndex: 40, ...(above ? { bottom: bounds.height - anchor.top + 6 } : { top: anchor.bottom + 6 }) }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button type="button" onClick={onClose} aria-label="Close" className="absolute right-1 top-1 p-1 text-zinc-500 hover:text-zinc-200">
        <X size={14} aria-hidden />
      </button>
      {kinds.map((k) => {
        return (
          <div key={k} className="pr-5">
            <TileInfo kind={k} />
            <div className="mt-1 flex gap-1">
              {mine(k) ? (
                <button
                  type="button"
                  onClick={() => emit('map_tile:remove', k)}
                  className="min-h-8 panel-cut-sm border border-zinc-700 px-2 text-[11px] text-zinc-300 hover:border-red-500 hover:text-red-400"
                >
                  Remove
                </button>
              ) : (
                <span className="self-center text-[10px] italic text-zinc-500">Placed by someone else</span>
              )}
              {DESTRUCTIBLE.has(k) && (
                <button
                  type="button"
                  onClick={() => emit('map_tile:destroy', k)}
                  title={k === 'wall' ? 'Destroyed by 2+ damage: becomes Rubble' : 'Destroyed by 2+ damage: gone'}
                  className="min-h-8 panel-cut-sm border border-zinc-700 px-2 text-[11px] text-zinc-300 hover:border-orange-500 hover:text-orange-300"
                >
                  Destroy{k === 'wall' ? ' → Rubble' : ''}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// A tile's name, colour and brief rules.
function TileInfo({ kind }) {
  const t = TILE_BY_KEY[kind];
  if (!t) return null;
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-wide" style={{ color: t.color }}>
        {t.name}
      </p>
      <p className="text-xs leading-snug text-zinc-300">{t.blurb}</p>
    </>
  );
}

function useOutsideClose(ref, onClose) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) latest.current?.();
    };
    // Next tick, so the tap that opened it doesn't close it.
    const id = setTimeout(() => window.addEventListener('pointerdown', onDown), 0);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [ref]);
}

const SWATCH = [[2, 2], [34, 2], [34, 34], [2, 34]];

// **The Map Tiles palette (decided, new)** — an overlay button at the left of
// the screen, shown only in Simple Combat and Combat. It opens a small
// vertical list of every tile: its look and name. Drag one onto a square to
// place it; tap it for a brief description of what it does.
export function MapTilePalette({ mode, left = 0, role, lockOnly = false }) {
  const [open, setOpen] = useState(false);
  // **Selecting a tile (decided):** a click selects it — the brush (see
  // lib/tileBrush.js) — and shows its card; the same one again deselects.
  const info = useTileBrush();
  const setInfo = (fn) => setTileBrush(typeof fn === 'function' ? fn(getTileBrush()) : fn);
  const boxRef = useRef(null);
  const isLocked = useObstacleLock();
  const borders = useBorderTool();
  // Closing the palette, or another mode, puts the selected tile down.
  useEffect(() => {
    if (!open) setTileBrush(null);
  }, [open]);
  useEffect(() => setTileBrush(null), [mode]);
  // …and so does leaving the Scene page (the palette unmounts).
  useEffect(() => () => setTileBrush(null), []);
  // One tool at a time: the Borders tool and the tile brush.
  useEffect(() => {
    if (borders.on) setTileBrush(null);
  }, [borders.on]);
  useEffect(() => {
    if (info) setBorderTool({ on: false });
  }, [info]);
  // Escape puts it down too.
  useEffect(() => {
    if (!info) return undefined;
    const onKey = (e) => e.key === 'Escape' && setTileBrush(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [info]);
  // The Borders tool is the Combat map's: leaving it puts the tool down.
  useEffect(() => {
    if (mode !== 'combat' || role !== 'gm') setBorderTool({ on: false });
  }, [mode, role]);
  // **A phone (play feedback 8): only the lock**, full size — tiles are placed
  // by Actions, or by the GM at a computer.
  if (lockOnly) {
    return (
      <div className="absolute top-1/2 -translate-y-1/2" style={{ left: left + 12, zIndex: 1000, marginLeft: 'var(--safe-left)' }}>
        <button
          type="button"
          onClick={() => setLocked(!isLocked)}
          title={isLocked ? 'Obstacles locked: they can’t be touched, and dragging over them moves the camera. Tap to unlock.' : 'Lock obstacles, so a stray drag can’t touch them'}
          aria-label={isLocked ? 'Unlock obstacles' : 'Lock obstacles'}
          aria-pressed={isLocked}
          data-obstacle-lock={isLocked ? 'on' : 'off'}
          className={`flex h-11 w-11 items-center justify-center panel-cut-sm border ${
            isLocked ? 'border-amber-500 bg-amber-900/60 text-amber-200' : 'border-zinc-700 bg-zinc-900/85 text-zinc-400'
          }`}
        >
          {isLocked ? <Lock size={18} aria-hidden /> : <LockOpen size={18} aria-hidden />}
        </button>
      </div>
    );
  }
  return (
    // The button stays put (decided): only it sits in the centred box; the
    // palette and its info hang beside it, centred on it.
    <div
      ref={boxRef}
      className="absolute -translate-y-1/2"
      // Centred, or under the turn order when that reaches lower (sweep Q3):
      // room for the Borders button above it.
      style={{ left: left + 12, top: 'max(50%, calc(var(--fight-rail-bottom, 0px) + 84px))', zIndex: 1000, marginLeft: 'var(--safe-left)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Map tiles"
        aria-label="Map tiles"
        aria-expanded={open}
        className={`flex h-11 w-11 shrink-0 items-center justify-center panel-cut-sm border ${
          open ? 'border-brand-500 bg-brand-900/70 text-brand-200' : 'border-zinc-700 bg-zinc-900/85 text-zinc-300 hover:border-brand-500 hover:text-brand-300'
        }`}
      >
        <Shapes size={18} aria-hidden />
      </button>
      {/* Map borders (GM, Combat map): the tool above the button. */}
      {role === 'gm' && mode === 'combat' && <BorderTool />}
      {/* The personal lock, under the button (it never moves the button). */}
      <button
        type="button"
        onClick={() => setLocked(!isLocked)}
        title={isLocked ? 'Obstacles locked: they can’t be touched, and dragging over them moves the camera. Tap to unlock.' : 'Lock obstacles, so a stray drag can’t touch them'}
        aria-label={isLocked ? 'Unlock obstacles' : 'Lock obstacles'}
        aria-pressed={isLocked}
        data-obstacle-lock={isLocked ? 'on' : 'off'}
        className={`absolute left-1/2 top-full mt-1 flex h-7 w-7 -translate-x-1/2 items-center justify-center panel-cut-sm border ${
          isLocked ? 'border-amber-500 bg-amber-900/60 text-amber-200' : 'border-zinc-700 bg-zinc-900/85 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
        }`}
      >
        {isLocked ? <Lock size={13} aria-hidden /> : <LockOpen size={13} aria-hidden />}
      </button>
      {open && (
      <div className="absolute left-full top-1/2 ml-1.5 flex -translate-y-1/2 items-center gap-1.5">
        <div className="flex max-h-[70vh] w-36 flex-col gap-0.5 overflow-y-auto panel-cut-sm border border-zinc-700 bg-zinc-950/90 p-1">
          {TILES.filter((t) => !t.hidden && !t.engineOnly && (!t.mapOnly || mode === 'combat')).map((t) => (
            <button
              key={t.key}
              type="button"
              data-tile-palette={t.key}
              onPointerDown={(e) => beginTileDrag({ kind: t.key }, e)}
              onClick={() => setInfo((k) => (k === t.key ? null : t.key))}
              aria-pressed={info === t.key}
              title={info === t.key ? 'Selected: click squares to place it. Click again to deselect.' : 'Click to select (then click squares to place), or drag it onto a square'}
              className={`flex items-center gap-2 rounded-sm border px-1 py-0.5 text-left ${info === t.key ? 'border-brand-500 bg-brand-900/50' : 'border-transparent hover:bg-zinc-900'}`}
              style={{ touchAction: 'none', cursor: 'grab' }}
            >
              <svg width="36" height="36" className="shrink-0" aria-hidden>
                <rect x="2" y="2" width="32" height="32" fill="rgba(24,24,27,0.9)" />
                <TileFrame quad={SWATCH} kinds={t.key === 'pit_trap' ? ['pit', 'trap'] : [t.key]} label={false} />
              </svg>
              <span className="font-display text-xs font-semibold uppercase leading-tight tracking-wide" style={{ color: t.color }}>
                {t.name}
              </span>
            </button>
          ))}
          {role === 'gm' && (
            <button
              type="button"
              onClick={() => window.confirm('Remove every tile from this fight’s board?') && socket.emit('map_tile:clear', { mode })}
              className="mt-1 flex items-center justify-center gap-1 rounded-sm border border-zinc-800 px-1 py-1 text-[10px] text-zinc-400 hover:border-red-500 hover:text-red-400"
            >
              <Trash2 size={11} aria-hidden /> Clear all tiles
            </button>
          )}
        </div>
        {info && (
          <div className="relative w-56 panel-cut-sm border border-zinc-700 bg-zinc-950/95 p-2 pr-6 shadow-xl">
            <button type="button" onClick={() => setInfo(null)} aria-label="Deselect" className="absolute right-1 top-1 p-1 text-zinc-500 hover:text-zinc-200">
              <X size={14} aria-hidden />
            </button>
            <TileInfo kind={info} />
            <p className="mt-1 text-[10px] italic text-zinc-500">Selected: click squares to place it, as many as you like. Click it again (or Esc) to deselect.</p>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

// **The Borders tool (decided, GM only, Combat map):** sits above the Map
// tiles button. On, the map takes taps and drags along square edges instead of
// panning: the GM picks Red (no movement but Teleports) or Purple (nothing
// crosses), and whether the borders drawn block range (yes by default — a
// solid line; no — dashed). A tap on a matching border removes it.
function BorderTool() {
  const tool = useBorderTool();
  return (
    <div className="absolute bottom-full left-0 mb-1.5">
      <button
        type="button"
        onClick={() => setBorderTool({ on: !tool.on })}
        title="Borders: draw red or purple lines on square edges"
        aria-label="Borders"
        aria-pressed={tool.on}
        data-border-tool={tool.on ? 'on' : 'off'}
        className={`flex h-11 w-11 items-center justify-center panel-cut-sm border ${
          tool.on ? 'border-brand-500 bg-brand-900/70 text-brand-200' : 'border-zinc-700 bg-zinc-900/85 text-zinc-300 hover:border-brand-500 hover:text-brand-300'
        }`}
      >
        <Fence size={18} aria-hidden />
      </button>
      {tool.on && (
        <div className="absolute bottom-0 left-full ml-1.5 w-60 space-y-2 panel-cut-sm border border-zinc-700 bg-zinc-950/95 p-2 shadow-xl" data-border-panel>
          <div className="flex items-center justify-between">
            <p className="font-display text-xs font-bold uppercase tracking-wide text-zinc-200">Borders</p>
            <button type="button" onClick={() => setBorderTool({ on: false })} aria-label="Close" className="p-0.5 text-zinc-500 hover:text-zinc-200">
              <X size={14} aria-hidden />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {Object.entries(BORDER_STYLE).map(([color, st]) => (
              <button
                key={color}
                type="button"
                onClick={() => setBorderTool({ color })}
                aria-pressed={tool.color === color}
                data-border-color={color}
                className={`flex min-h-9 items-center justify-center gap-1.5 panel-cut-sm border text-[11px] font-bold uppercase tracking-wide ${
                  tool.color === color ? 'bg-zinc-800 text-zinc-100' : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
                style={tool.color === color ? { borderColor: st.stroke } : undefined}
              >
                <span className="h-1 w-5 rounded-full" style={{ background: st.stroke, boxShadow: `0 0 6px ${st.glow}` }} />
                {color}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-snug text-zinc-400">{BORDER_STYLE[tool.color].blurb}</p>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-300">Blocks range</span>
            <div className="flex overflow-hidden panel-cut-sm border border-zinc-700" role="group" aria-label="Blocks range">
              {[
                [true, 'Yes'],
                [false, 'No'],
              ].map(([v, label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setBorderTool({ blocksRange: v })}
                  aria-pressed={tool.blocksRange === v}
                  data-border-range={label.toLowerCase()}
                  className={`min-h-7 px-2.5 text-[11px] font-bold ${tool.blocksRange === v ? 'bg-brand-600 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <svg width="100%" height="10" aria-hidden>
            <line x1="4" y1="5" x2="96%" y2="5" stroke={BORDER_STYLE[tool.color].stroke} strokeWidth="4" strokeLinecap="round" strokeDasharray={tool.blocksRange ? undefined : '9 7'} />
          </svg>
          <p className="text-[10px] italic leading-snug text-zinc-500">
            Tap an edge between squares, or drag along a line of them. Tap a matching border to remove it. Solid: blocks range; dashed: doesn&rsquo;t.
          </p>
          <button
            type="button"
            onClick={() => window.confirm('Remove every border from this map?') && socket.emit('map_border:clear')}
            className="flex w-full items-center justify-center gap-1 rounded-sm border border-zinc-800 px-1 py-1 text-[10px] text-zinc-400 hover:border-red-500 hover:text-red-400"
          >
            <Trash2 size={11} aria-hidden /> Clear all borders
          </button>
        </div>
      )}
    </div>
  );
}
