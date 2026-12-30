import { useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';

// **The emoji tray (decided)** for names — characters, folders, Scene
// Pictures. Any copied or typed text emoji works in every name field; this
// just puts a handful one click away. `insertAt` drops one in at the cursor
// of an <input> (replacing a selection) and puts the cursor after it.
export const NAME_EMOJI = [
  '🔥', '⚡', '❄️', '🌊', '🍃', '🌙', '☀️', '⭐', '✨', '💥',
  '🥋', '⚔️', '🗡️', '🛡️', '👊', '🎯', '🏆', '👑', '💀', '☠️',
  '🐉', '🐲', '🐯', '🦊', '🐺', '🐍', '🦅', '🐼', '🕷️', '🦂',
  '🏯', '⛩️', '🗺️', '📜', '🎭', '🃏', '💎', '🔮', '🩸', '🌸',
  '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '☯️', '★',
];

export function insertAt(el, value, emoji, maxLength = 120) {
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  const next = (value.slice(0, start) + emoji + value.slice(end)).slice(0, maxLength);
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    const at = Math.min(next.length, start + emoji.length);
    el.setSelectionRange(at, at);
  });
  return next;
}

// The grid itself (`onPick(emoji)`); clicks never steal the input's focus.
export function EmojiGrid({ onPick }) {
  return (
    <div className="grid w-max grid-cols-[repeat(10,1.75rem)] gap-1 panel-cut-sm border border-zinc-800 bg-zinc-950/95 p-1.5 shadow-xl" role="group" aria-label="Emoji" data-testid="emoji-grid">
      {NAME_EMOJI.map((e) => (
        <button
          key={e}
          type="button"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => onPick(e)}
          className="flex h-7 w-7 items-center justify-center rounded-sm text-lg hover:bg-zinc-800"
          title={`Add ${e}`}
        >
          {e}
        </button>
      ))}
    </div>
  );
}

// A small 😊 button with the grid in a popover under it, for a name field:
// `inputRef` (the <input>), `value`, `onChange(next)`.
export default function EmojiPicker({ inputRef, value, onChange, maxLength = 120, className = '', align = 'right' }) {
  const [open, setOpen] = useState(false);
  // `align="auto"`: open toward whichever side has room for the grid.
  const [side, setSide] = useState(align === 'left' ? 'left' : 'right');
  const box = useRef(null);
  const toggle = () => {
    if (!open && align === 'auto' && box.current) {
      const r = box.current.getBoundingClientRect();
      setSide(r.left + 300 > window.innerWidth ? 'right' : 'left');
    }
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={box} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        aria-pressed={open}
        aria-label="Emoji"
        title="Add an emoji"
        className={`flex h-full min-h-8 w-8 items-center justify-center panel-cut-sm border ${
          open ? 'border-brand-500 bg-brand-900/60 text-brand-200' : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-brand-500 hover:text-zinc-200'
        }`}
      >
        <Smile size={15} aria-hidden />
      </button>
      {open && (
        <div className={`absolute top-full z-[4100] mt-1 ${side === 'left' ? 'left-0' : 'right-0'}`}>
          <EmojiGrid onPick={(e) => onChange(insertAt(inputRef.current, value, e, maxLength))} />
        </div>
      )}
    </div>
  );
}
