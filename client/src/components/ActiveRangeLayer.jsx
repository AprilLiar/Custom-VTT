import { useEffect, useRef, useState } from 'react';
import { socket } from '../socket.js';
import { useRangeOpacity } from '../lib/rangeOpacity.js';

// **The active fighter's attack range (decided, batch 3):** during a fight,
// the squares the active fighter can reach now are shaded red on the map or
// lane — from their own square, their Copies' and (Mastermind) allies' — at
// the GM's opacity (Settings, default 50%). The server works them out
// (`fight:active_range`, with modifiers and sight), refreshed whenever the stage changes. It stays
// up during choices too (decided: the table shares a player monitor), under
// whatever is being picked.
//
// **Attached to the token (decided, play feedback: "the red squares lag behind
// on the previous spot"):** the squares measured from the fighter's own square
// (`own`) are drawn relative to where the token is SHOWN right now — `follow`,
// its displayed square (a drag in progress, a move still animating) — so they
// move with it at once, even for a one-square step, and the server's exact
// answer (walls, sight) lands a moment later. Replies are numbered: an older
// one arriving late never puts the range back on the previous spot.
export default function ActiveRangeLayer({ mode, active = true, quadOf, width, height, zIndex = 4, follow = null }) {
  const [range, setRange] = useState(null);
  const opacity = useRangeOpacity() / 100;
  const seq = useRef(0);
  useEffect(() => {
    if (!active) {
      setRange(null);
      return undefined;
    }
    let alive = true;
    let timer = null;
    const load = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const mine = ++seq.current;
        socket.emit('fight:active_range', { mode }, (r) => alive && mine === seq.current && setRange(r ?? null));
      }, 80);
    };
    load();
    socket.on('stage:updated', load);
    return () => {
      alive = false;
      clearTimeout(timer);
      socket.off('stage:updated', load);
    };
  }, [mode, active]);
  if (!range?.squares?.length || opacity <= 0) return null;
  // How far the token is drawn from where the range was measured.
  const same = follow && range.origin && (follow.combatantId == null || follow.combatantId === range.combatantId);
  const dc = same ? follow.col - range.origin.col : 0;
  const dr = same ? follow.row - range.origin.row : 0;
  const shown = new Map();
  for (const sq of range.squares) {
    const col = sq.own ? sq.col + dc : sq.col;
    const row = sq.own ? sq.row + dr : sq.row;
    if (same && col === follow.col && row === follow.row) continue; // never under the token itself
    shown.set(`${col},${row}`, { col, row });
  }
  return (
    <svg className="pointer-events-none absolute inset-0" width={width} height={height} style={{ zIndex }} aria-hidden data-range-origin={range.origin ? `${range.origin.col},${range.origin.row}` : ''}>
      {[...shown.values()].map((sq) => {
        const q = quadOf(sq.col, sq.row);
        return q ? <polygon key={`${sq.col},${sq.row}`} data-range-square={`${sq.col},${sq.row}`} points={q.map((p) => p.join(',')).join(' ')} fill={`rgba(239,68,68,${(opacity * 0.6).toFixed(3)})`} stroke={`rgba(239,68,68,${Math.min(1, opacity * 1.2).toFixed(3)})`} strokeWidth="1" /> : null;
      })}
    </svg>
  );
}
