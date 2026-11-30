import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, NotebookText, Play, Plus, Trash2 } from 'lucide-react';
import { socket } from '../socket.js';
import { getMasterNote, getSceneNotes } from '../lib/api.js';
import DialogShell from './DialogShell.jsx';

// **The notes row (decided, from the Tarrot VTT — vttprojectplan.md, "Scene
// notes").** GM only. Under the Scene / Simple Combat / Combat switch: up to 9
// round numbered buttons — the active Scene's notes, the same 9 in all three
// modes — and, while there are fewer than 9, a dashed + for the next one.
//   - A **Note** (outlined) is text, with an optional title.
//   - A **Card** (filled) is a title and an optional second line; Play shows it
//     to everyone full-screen, the same beat as a Timestamp (TimestampCutscene).
// Hover a button (mouse) to read the whole note in a bubble under it — a
// Card's bubble has its own Play button; a tap or click opens the editor
// (Note / Card, the number it sits at, Delete with a confirm step, Save, and
// for a Card "Save & show"). Keys, while nothing is being typed: 1-9 open
// that note, Shift+1-9 plays that Card. The book icon after the row opens the
// Master Note (one for the whole campaign). Server: server/index.js
// `scene_note:*` (`scene_notes:updated` carries the Scene's whole list).
export const MAX_SCENE_NOTES = 9;
const GM = { role: 'gm' };
const roundBtn = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold shadow-md transition';

function useSceneNotes(sceneId) {
  const [notes, setNotes] = useState([]);
  useEffect(() => {
    let live = true;
    setNotes([]);
    if (sceneId == null) return undefined;
    const load = () =>
      getSceneNotes(sceneId, GM)
        .then((rows) => live && Array.isArray(rows) && setNotes(rows))
        .catch(console.error);
    load();
    const onUpdated = (u) => u?.sceneId === sceneId && setNotes(u.notes ?? []);
    socket.on('scene_notes:updated', onUpdated);
    // A reconnect may have missed an update.
    socket.on('connect', load);
    return () => {
      live = false;
      socket.off('scene_notes:updated', onUpdated);
      socket.off('connect', load);
    };
  }, [sceneId]);
  return notes;
}

const isTyping = () => {
  const el = document.activeElement;
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
};

// `inline`: inside the phone's More sheet (no hover there: taps open).
export default function SceneNotesRow({ sceneId, inline = false }) {
  const notes = useSceneNotes(sceneId);
  const [open, setOpen] = useState(null); // a note id, or 'new'
  const [masterOpen, setMasterOpen] = useState(false);
  const current = open != null && open !== 'new' ? notes.find((n) => n.id === open) ?? null : null;
  // A note deleted elsewhere closes its editor.
  useEffect(() => {
    if (open != null && open !== 'new' && !current) setOpen(null);
  }, [open, current]);

  const latest = useRef({ notes, open, masterOpen });
  latest.current = { notes, open, masterOpen };
  useEffect(() => {
    if (inline) return undefined;
    const onKey = (e) => {
      const { notes: list, open: o, masterOpen: m } = latest.current;
      if (o != null || m || isTyping() || e.altKey || e.ctrlKey || e.metaKey) return;
      // e.code, so Shift+1 still reads as "1" on every keyboard layout.
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!digit) return;
      const note = list[Number(digit) - 1];
      if (!note) return;
      e.preventDefault();
      if (e.shiftKey) {
        if (note.kind === 'card') socket.emit('scene_note:play', { noteId: note.id });
      } else setOpen(note.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inline]);

  if (sceneId == null) return null;
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${inline ? '' : 'justify-center'}`} data-testid="scene-notes">
      {notes.map((n, i) => (
        <NoteButton key={n.id} note={n} number={i + 1} hover={!inline} onOpen={() => setOpen(n.id)} />
      ))}
      {notes.length < MAX_SCENE_NOTES && (
        <button
          type="button"
          onClick={() => setOpen('new')}
          aria-label="New note"
          title="New note"
          data-testid="scene-note-add"
          className={`${roundBtn} border-2 border-dashed border-zinc-500 bg-zinc-950/60 text-zinc-300 hover:border-brand-400 hover:text-brand-200`}
        >
          <Plus size={15} aria-hidden />
        </button>
      )}
      <button
        type="button"
        onClick={() => setMasterOpen(true)}
        aria-label="Master Note"
        title="Master Note — one for the whole campaign"
        className={`${roundBtn} ml-1 border border-zinc-700 bg-zinc-950/80 text-zinc-400 hover:border-brand-500 hover:text-brand-300`}
      >
        <NotebookText size={15} aria-hidden />
      </button>
      {open === 'new' && <NoteEditor sceneId={sceneId} note={null} number={notes.length + 1} count={notes.length + 1} onClose={() => setOpen(null)} />}
      {current && <NoteEditor sceneId={sceneId} note={current} number={notes.indexOf(current) + 1} count={notes.length} onClose={() => setOpen(null)} />}
      {masterOpen && <MasterNoteDialog onClose={() => setMasterOpen(false)} />}
    </div>
  );
}

function NoteButton({ note, number, hover, onOpen }) {
  const [shown, setShown] = useState(false);
  const card = note.kind === 'card';
  return (
    <span className="relative" onPointerEnter={(e) => hover && e.pointerType === 'mouse' && setShown(true)} onPointerLeave={() => setShown(false)}>
      <button
        type="button"
        onClick={() => {
          setShown(false);
          onOpen();
        }}
        aria-label={card ? `Card ${number}: ${note.title}` : `Note ${number}${note.title ? `: ${note.title}` : ''}`}
        data-testid="scene-note"
        data-kind={note.kind}
        className={`${roundBtn} ${
          card ? 'border border-amber-300 bg-amber-400 text-zinc-950 hover:bg-amber-300' : 'border border-zinc-400/70 bg-zinc-950/75 text-zinc-100 backdrop-blur hover:border-brand-400'
        }`}
      >
        {number}
      </button>
      {shown && <NoteBubble note={note} />}
    </span>
  );
}

// The whole note under its button — a speech bubble pointing up at it.
function NoteBubble({ note }) {
  const card = note.kind === 'card';
  const empty = !note.title?.trim() && !note.body?.trim();
  return (
    <div className="absolute left-1/2 top-full z-40 w-72 -translate-x-1/2 pt-2.5" data-testid="note-bubble">
      <div className="relative panel-cut-sm border border-zinc-600 bg-zinc-950/95 px-3 py-2 text-left text-sm text-zinc-100 shadow-xl">
        <span className="absolute -top-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-l border-t border-zinc-600 bg-zinc-950" aria-hidden />
        <div className="relative max-h-72 overflow-y-auto whitespace-pre-wrap break-words">
          {empty ? (
            <span className="italic text-zinc-500">(empty)</span>
          ) : (
            <>
              {note.title && <p className={`font-display font-bold ${card ? 'text-base uppercase tracking-wide text-amber-300' : 'text-zinc-50'}`}>{note.title}</p>}
              {note.body && <p className={card ? 'text-zinc-300' : 'text-zinc-200'}>{note.body}</p>}
            </>
          )}
        </div>
        {card && (
          <button
            type="button"
            onClick={() => socket.emit('scene_note:play', { noteId: note.id })}
            className="relative mt-2 inline-flex min-h-8 items-center gap-1 panel-cut-sm bg-amber-500 px-2.5 text-xs font-bold uppercase tracking-wide text-zinc-950 hover:bg-amber-400"
          >
            <Play size={12} aria-hidden /> Show to everyone
          </button>
        )}
      </div>
    </div>
  );
}

const inputClass = 'w-full panel-cut-sm border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-sm text-zinc-100 outline-none focus:border-brand-500';
const btn = 'min-h-10 panel-cut-sm border border-zinc-700 px-3 text-xs font-bold uppercase tracking-wide text-zinc-200 hover:border-zinc-500 disabled:opacity-40';

function NoteEditor({ sceneId, note, number, count, onClose }) {
  const [kind, setKind] = useState(note?.kind ?? 'note');
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const card = kind === 'card';
  const canSave = !card || title.trim().length > 0;
  const name = `${card ? 'Card' : 'Note'} ${number}`;

  const save = () =>
    new Promise((resolve) => {
      const done = (r) => {
        if (r?.error) setError(r.error);
        resolve(r ?? { ok: true });
      };
      if (note) socket.emit('scene_note:update', { noteId: note.id, kind, title, body }, done);
      else socket.emit('scene_note:create', { sceneId, kind, title, body }, done);
    });
  const saveAndClose = async () => {
    if (!canSave) return;
    if ((await save()).ok) onClose();
  };
  // Ctrl/Cmd+Enter saves from anywhere in the editor.
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      saveAndClose();
    }
  };
  const move = (to) => note && socket.emit('scene_note:move', { noteId: note.id, position: to });

  return (
    <DialogShell title={note ? name : `New ${card ? 'Card' : 'Note'}`} onClose={onClose} maxWidth="max-w-lg" portal zIndex={1200}>
      <div className="flex flex-col gap-3" onKeyDown={onKeyDown} data-testid="note-dialog">
        <div className="flex items-center gap-2">
          <div className="flex flex-1 panel-cut-sm border border-zinc-700 p-0.5" role="radiogroup" aria-label="Kind">
            {[
              ['note', 'Note'],
              ['card', 'Card'],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                data-testid={`note-kind-${k}`}
                onClick={() => setKind(k)}
                className={`min-h-9 flex-1 panel-cut-sm font-display text-xs font-bold uppercase tracking-wide ${kind === k ? (k === 'card' ? 'bg-amber-500 text-zinc-950' : 'bg-brand-600 text-white') : 'text-zinc-400 hover:text-zinc-100'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {note && (
            <div className="flex items-center gap-0.5 text-xs text-zinc-400" aria-label="Number">
              <button type="button" onClick={() => move(number - 1)} disabled={number <= 1} aria-label="Move left" className="p-1.5 hover:text-zinc-100 disabled:opacity-30">
                <ChevronLeft size={16} aria-hidden />
              </button>
              <span className="w-10 text-center font-mono">
                {number}/{count}
              </span>
              <button type="button" onClick={() => move(number + 1)} disabled={number >= count} aria-label="Move right" className="p-1.5 hover:text-zinc-100 disabled:opacity-30">
                <ChevronRight size={16} aria-hidden />
              </button>
            </div>
          )}
        </div>
        {card ? (
          <>
            <p className="text-xs text-zinc-500">Shown to everyone full-screen for a few seconds, like a Timestamp.</p>
            <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Title
              <input autoFocus className={inputClass} data-testid="note-title" maxLength={120} value={title} placeholder="Three days later…" onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Second line (optional)
              <input className={inputClass} data-testid="note-subtitle" maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
          </>
        ) : (
          <>
            <input autoFocus className={inputClass} data-testid="note-title" maxLength={200} value={title} placeholder="Title (optional)" onChange={(e) => setTitle(e.target.value)} />
            <textarea className={`${inputClass} min-h-48`} data-testid="note-body" maxLength={8000} value={body} placeholder="Only you see this note." onChange={(e) => setBody(e.target.value)} />
          </>
        )}
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {note &&
              (deleting ? (
                <button
                  type="button"
                  data-testid="note-delete-confirm"
                  onClick={() => {
                    socket.emit('scene_note:delete', { noteId: note.id });
                    onClose();
                  }}
                  className={`${btn} border-red-500 bg-red-900/40 text-red-200`}
                >
                  Delete it
                </button>
              ) : (
                <button type="button" data-testid="note-delete" onClick={() => setDeleting(true)} className={`${btn} inline-flex items-center gap-1 text-red-300`}>
                  <Trash2 size={13} aria-hidden /> Delete
                </button>
              ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {card && (
              <button
                type="button"
                data-testid="note-show"
                disabled={!canSave}
                onClick={async () => {
                  const r = await save();
                  if (!r.ok) return;
                  const id = note?.id ?? r.id;
                  if (id != null) socket.emit('scene_note:play', { noteId: id });
                }}
                className={`${btn} inline-flex items-center gap-1 border-amber-500 text-amber-200`}
              >
                <Play size={13} aria-hidden /> Save &amp; show
              </button>
            )}
            <button type="button" onClick={onClose} className={btn}>
              Close
            </button>
            <button type="button" data-testid="note-save" disabled={!canSave} onClick={saveAndClose} className={`${btn} border-brand-500 bg-brand-600 text-white`} title="Save (Ctrl+Enter)">
              Save
            </button>
          </div>
        </div>
      </div>
    </DialogShell>
  );
}

// The Master Note: one note for the whole campaign, whatever Scene is up.
function MasterNoteDialog({ onClose }) {
  const [body, setBody] = useState(null);
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    getMasterNote(GM)
      .then((row) => setBody(row?.body ?? ''))
      .catch(console.error);
  }, []);
  const save = () => {
    socket.emit('master_note:update', { body: body ?? '' });
    setSaved(true);
  };
  // Closing never loses what was typed.
  const close = () => {
    if (!saved && body != null) save();
    onClose();
  };
  return (
    <DialogShell title="Master Note" onClose={close} maxWidth="max-w-2xl" portal zIndex={1200}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-zinc-500">One note for the whole campaign — the same whatever Scene is up. Only you see it.</p>
        {body == null ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <textarea
            autoFocus
            className={`${inputClass} min-h-[50dvh]`}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setSaved(false);
            }}
            onBlur={() => !saved && save()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                save();
              }
            }}
          />
        )}
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-zinc-500">{saved ? 'Saved' : 'Unsaved — saves when you leave the box'}</span>
          <button type="button" onClick={save} disabled={saved} className={`${btn} border-brand-500 bg-brand-600 text-white`}>
            Save
          </button>
        </div>
      </div>
    </DialogShell>
  );
}
