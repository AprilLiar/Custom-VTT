import { useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';
import DialogShell from './DialogShell.jsx';
import { EmojiGrid, insertAt } from './EmojiPicker.jsx';

// **Our own name dialog (decided)** — in place of the browser's
// `window.prompt`, which the app can't style, can't extend, and which some
// browsers and OS emoji pickers won't type into. One text field (Enter
// saves, Escape cancels), the whole name selected so typing replaces it, and
// an emoji tray: a click drops the emoji in at the cursor. Any pasted or
// typed copyable text emoji works too.
//
// Used for renaming folders (every folder tree) and naming Scene Pictures.
export default function NameDialog({ title, initial = '', placeholder = 'Name', maxLength = 120, saveLabel = 'Save', onSave, onClose }) {
  const [value, setValue] = useState(initial ?? '');
  const [tray, setTray] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const save = (e) => {
    e?.preventDefault();
    const name = value.trim();
    if (!name) return;
    onSave(name);
    onClose();
  };

  const insert = (emoji) => setValue(insertAt(inputRef.current, value, emoji, maxLength));

  return (
    <DialogShell title={title} onClose={onClose} portal centered zIndex={4000}>
      <form onSubmit={save} className="space-y-3" data-testid="name-dialog">
        <div className="flex gap-2">
          <input
            ref={inputRef}
            value={value}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            data-testid="name-dialog-input"
            className="min-h-11 min-w-0 flex-1 panel-cut-sm border border-zinc-700 bg-zinc-900 px-3 text-base text-zinc-100 outline-none focus:border-brand-500"
          />
          <button
            type="button"
            onClick={() => setTray((v) => !v)}
            aria-pressed={tray}
            aria-label="Emoji"
            title="Emoji"
            className={`flex min-h-11 w-11 shrink-0 items-center justify-center panel-cut-sm border ${
              tray ? 'border-brand-500 bg-brand-900/60 text-brand-200' : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-brand-500'
            }`}
          >
            <Smile size={18} aria-hidden />
          </button>
        </div>
        {tray && <EmojiGrid onPick={insert} />}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={!value.trim()}
            className="min-h-11 flex-1 panel-cut-sm border border-brand-500 bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-500 disabled:opacity-40"
          >
            {saveLabel}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 panel-cut-sm border border-zinc-700 bg-zinc-800 px-4 text-sm text-zinc-300 hover:border-zinc-500"
          >
            Cancel
          </button>
        </div>
      </form>
    </DialogShell>
  );
}
