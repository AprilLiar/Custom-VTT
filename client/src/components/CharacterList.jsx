import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useRole } from '../roleContext.jsx';
import { socket } from '../socket.js';
import { useRoster } from '../lib/useRoster.js';
import {
  createCharacter,
  deleteCharacter,
  getCharacterFolders,
} from '../lib/api.js';
import { fileToPortrait, portraitSrc } from '../lib/image.js';
import { cropOf } from '../lib/imageCrop.js';
import { usePictureUpload } from '../lib/usePictureUpload.jsx';
import CroppedImage from './CroppedImage.jsx';
import { flattenFolderTree, folderPath } from '../lib/folders.js';
import FolderTreeNav from './FolderTreeNav.jsx';
import EmojiPicker from './EmojiPicker.jsx';
import DialogShell from './DialogShell.jsx';
import { initialOf } from '../lib/initial.js';

// Mobile readiness (Change 002) §9: dragging a character card onto the
// folder sidebar has no touch equivalent, so this is the tap alternative —
// same character:set_folder event, just a picked row instead of a drop
// target. GM-only, matching the drag gesture's own gating.
function MoveToFolderDialog({ character, folders, onClose }) {
  const flat = flattenFolderTree(folders);
  const moveTo = (folderId) => {
    socket.emit('character:set_folder', { characterId: character.id, folderId });
    onClose();
  };
  return (
    <DialogShell title={`Move ${character.name} to…`} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-0.5">
        <button
          onClick={() => moveTo(null)}
          className={`flex min-h-11 w-full items-center truncate panel-cut-sm px-2 text-left text-sm font-semibold ${
            (character.folder_id ?? null) == null
              ? 'bg-zinc-700 text-zinc-100'
              : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
          }`}
        >
          🏠 All Characters
        </button>
        {flat.map(({ folder, depth, path }) => (
          <button
            key={folder.id}
            onClick={() => moveTo(folder.id)}
            title={path}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className={`flex min-h-11 w-full items-center truncate panel-cut-sm pr-2 text-left text-sm font-semibold ${
              character.folder_id === folder.id
                ? 'bg-zinc-700 text-zinc-100'
                : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
            }`}
          >
            📁 {folder.name}
          </button>
        ))}
      </div>
    </DialogShell>
  );
}

// **Plain create (decided, revised — the pivot).** Name, PC/NPC, folder and an
// optional profile picture, then straight to the sheet's own tabs. There used
// to be a step-by-step Character Creation wizard on the sheet as well (Stats,
// Stance, Moves, Perks, Quirks); everything it set up went with the old system.
function AddCharacterForm({ folders, currentFolder, onDone }) {
  const { role } = useRole();
  const [name, setName] = useState('');
  const nameInRef = useRef(null);
  const [type, setType] = useState('pc');
  const [folderId, setFolderId] = useState(currentFolder);
  const [busy, setBusy] = useState(false);
  // The picked picture's fields, held until Create — the same shape the
  // sheet's own portrait upload sends ({ imageData, imageMimeType, crop… }).
  const [picture, setPicture] = useState(null);
  const fileRef = useRef(null);
  const flatFolders = flattenFolderTree(folders);
  const upload = usePictureUpload({
    process: fileToPortrait,
    name: name || 'New character',
    previewSizes: [
      { label: 'In the roster', px: 32 },
      { label: 'On the sheet', px: 96 },
    ],
    onPicked: (fields) => setPicture(fields),
  });
  const previewCrop = picture
    ? cropOf({ crop_x: picture.cropX, crop_y: picture.cropY, crop_w: picture.cropW, crop_h: picture.cropH })
    : null;

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      // Players always create PCs — the type selector is GM-only. Folder
      // assignment is likewise GM-only; Players' new characters land at root.
      await createCharacter({
        name: name.trim(),
        characterType: role === 'gm' ? type : 'pc',
        folderId: role === 'gm' ? folderId : null,
        ...(picture ?? {}),
      });
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 panel-cut-lg border border-zinc-700 bg-zinc-900 p-4"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          title="Add a profile picture (optional)"
          className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden panel-cut-sm border border-zinc-700 bg-zinc-800 hover:border-brand-500"
        >
          {upload.busy ? (
            <span className="text-xs text-zinc-500">…</span>
          ) : picture ? (
            <CroppedImage
              src={`data:${picture.imageMimeType};base64,${picture.imageData}`}
              alt="Profile picture"
              crop={previewCrop}
              className="h-full w-full"
            />
          ) : (
            <span className="px-1 text-center text-[10px] text-zinc-500">Add picture</span>
          )}
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={upload.pick} />
        {upload.dialog}
        <input
          ref={nameInRef}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Character name"
          className="min-w-0 flex-1 panel-cut-sm border border-zinc-700 bg-zinc-800 px-3 py-2 text-zinc-100 outline-none focus:border-brand-500"
        />
        <EmojiPicker inputRef={nameInRef} value={name} onChange={setName} className="self-stretch" />
      </div>
      {role === 'gm' && (
        <div className="flex overflow-hidden panel-cut-sm border border-zinc-700 text-sm font-semibold">
          {['pc', 'npc'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`flex-1 py-1.5 uppercase ${
                type === t ? 'bg-brand-600 text-white' : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      {role === 'gm' && (
        <select
          value={folderId ?? ''}
          onChange={(e) => setFolderId(e.target.value ? Number(e.target.value) : null)}
          className="panel-cut-sm border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-zinc-300 outline-none focus:border-brand-500"
        >
          <option value="">Folder: root</option>
          {flatFolders.map(({ folder, path }) => (
            <option key={folder.id} value={folder.id}>
              Folder: {path}
            </option>
          ))}
        </select>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!name.trim() || busy || upload.busy}
          className="flex-1 panel-cut-sm bg-brand-600 py-2 font-semibold hover:bg-brand-500 disabled:opacity-40"
        >
          Create
        </button>
        <button
          type="button"
          onClick={onDone}
          className="panel-cut-sm border border-zinc-700 px-4 text-zinc-400 hover:bg-zinc-800"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function CharacterList() {
  const { role } = useRole();
  const navigate = useNavigate();
  const location = useLocation();
  const characters = useRoster();
  const [folders, setFolders] = useState(null);
  const [adding, setAdding] = useState(false);
  // folder id | null = root. A sheet's back arrow returns here with the folder
  // it was opened from (`location.state.folder`).
  const [currentFolder, setCurrentFolder] = useState(() => location.state?.folder ?? null);
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState(null); // character being re-filed on mobile

  useEffect(() => {
    // Folders only. The roster itself is useRoster's job — refetching it on
    // `character:updated` meant reloading the whole list on every Stamina
    // change, and a character's own re-filing arrives on that same payload.
    const refetchFolders = () => getCharacterFolders().then(setFolders).catch(console.error);
    refetchFolders();
    const events = ['character_folder:created', 'character_folder:updated'];
    for (const ev of events) socket.on(ev, refetchFolders);
    // If the folder currently being viewed is the one that just got deleted,
    // follow it up to its parent (or root) rather than showing a stale
    // "This folder is empty" for a folder id that no longer exists.
    const onFolderDeleted = ({ folderId, parentFolderId }) => {
      refetchFolders();
      setCurrentFolder((prev) => (prev === folderId ? parentFolderId ?? null : prev));
    };
    socket.on('character_folder:deleted', onFolderDeleted);
    return () => {
      for (const ev of events) socket.off(ev, refetchFolders);
      socket.off('character_folder:deleted', onFolderDeleted);
    };
  }, []);

  if (!characters || !folders) return <p className="text-zinc-500">Loading…</p>;
  // A folder that no longer exists (deleted while the sheet was open) → root.
  if (currentFolder != null && !folders.some((f) => f.id === currentFolder)) {
    setCurrentFolder(null);
    return null;
  }

  const roleVisible =
    role === 'gm' ? characters : characters.filter((c) => c.character_type === 'pc');
  const visible = roleVisible.filter((c) => (c.folder_id ?? null) === currentFolder);

  const remove = async (character) => {
    const sure = window.confirm(
      `Delete ${character.name}? This permanently removes their Counters, Role-play, Relationships board and Scene Pictures.`
    );
    if (sure) await deleteCharacter(character.id);
  };

  // Drag a character card onto a folder tab (or root) to file it — only
  // touches folder_id. GM-only, mirroring the move folder pattern.
  const onDropOnFolder = (e, targetFolderId) => {
    e.preventDefault();
    const characterId = Number(e.dataTransfer.getData('text/character-id'));
    if (characterId) socket.emit('character:set_folder', { characterId, folderId: targetFolderId });
  };

  return (
    // Desktop (decided): the roster uses the whole width — the folder tree is a
    // sticky sidebar and the cards fill as many columns as fit (each at least
    // ~12rem), so a wide screen shows more characters, not wider ones.
    <div className="mx-auto w-full max-w-[120rem]">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Characters</h1>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="panel-cut-sm bg-brand-600 px-4 py-2 font-semibold hover:bg-brand-500"
          >
            + Add Character
          </button>
        )}
      </div>

      {/* Folder navigation — everyone can browse, only the GM can manage.
          Mobile readiness (Change 002) §9.2A: a fixed sidebar squeezes the
          card grid down to nothing on a phone, so below md it collapses
          into a trigger button that opens the same FolderTreeNav in a
          bottom-sheet dialog instead. */}
      {(folders.length > 0 || role === 'gm') && (
        <button
          onClick={() => setMobileFoldersOpen(true)}
          className="mb-4 flex min-h-11 w-full items-center gap-2 panel-cut-sm border border-zinc-700 bg-zinc-900 px-3 text-left text-sm font-semibold text-zinc-300 hover:bg-zinc-800 md:hidden"
        >
          📁 {currentFolder == null ? 'All Characters' : folderPath(currentFolder, folders)}
          <span className="ml-auto text-xs text-zinc-500">Change…</span>
        </button>
      )}
      {mobileFoldersOpen && (
        <DialogShell title="Folders" onClose={() => setMobileFoldersOpen(false)} maxWidth="max-w-sm">
          <FolderTreeNav
            folders={folders}
            currentFolderId={currentFolder}
            onSelect={(id) => {
              setCurrentFolder(id);
              setMobileFoldersOpen(false);
            }}
            canManage={role === 'gm'}
            onCreate={(name, parentFolderId) =>
              socket.emit('character_folder:create', { name, parentFolderId })
            }
            onRename={(folderId, name) => socket.emit('character_folder:rename', { folderId, name })}
            onDelete={(folderId) => socket.emit('character_folder:delete', { folderId })}
            onDropOnFolder={onDropOnFolder}
            rootLabel="All Characters"
            nounLabel="folder"
          />
        </DialogShell>
      )}
      {moveTarget && (
        <MoveToFolderDialog
          character={moveTarget}
          folders={folders}
          onClose={() => setMoveTarget(null)}
        />
      )}

      <div className="flex gap-4">
        {(folders.length > 0 || role === 'gm') && (
          <aside className="hidden w-44 shrink-0 self-start md:sticky md:top-0 md:block xl:w-56">
            <FolderTreeNav
              folders={folders}
              currentFolderId={currentFolder}
              onSelect={setCurrentFolder}
              canManage={role === 'gm'}
              onCreate={(name, parentFolderId) =>
                socket.emit('character_folder:create', { name, parentFolderId })
              }
              onRename={(folderId, name) =>
                socket.emit('character_folder:rename', { folderId, name })
              }
              onDelete={(folderId) => socket.emit('character_folder:delete', { folderId })}
              onDropOnFolder={onDropOnFolder}
              rootLabel="All Characters"
              nounLabel="folder"
            />
          </aside>
        )}

        <div className="min-w-0 flex-1">
          {adding && (
            <div className="mb-4">
              <AddCharacterForm
                folders={folders}
                currentFolder={currentFolder}
                onDone={() => setAdding(false)}
              />
            </div>
          )}

          {visible.length === 0 && !adding ? (
            <p className="text-zinc-500">
              {currentFolder == null ? 'No characters yet — add the first one.' : 'This folder is empty.'}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]">
              {visible.map((c) => {
                const src = portraitSrc(c);
                const path = folderPath(c.folder_id, folders);
                return (
                  <div
                    key={c.id}
                    draggable={role === 'gm'}
                    onDragStart={(e) => e.dataTransfer.setData('text/character-id', String(c.id))}
                    onClick={() => navigate(`/character/${c.id}`, { state: { fromFolder: currentFolder } })}
                    className="group flex cursor-pointer flex-col overflow-hidden panel-cut-lg border border-zinc-800 bg-zinc-900 transition hover:border-brand-600"
                  >
                    <div className="relative flex h-56 items-center justify-center bg-zinc-800">
                      {src ? (
                        <CroppedImage src={src} alt={c.name} crop={cropOf(c)} loading="lazy" className="h-full w-full" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-5xl font-bold text-zinc-600">
                          {initialOf(c.name)}
                        </span>
                      )}
                      {/* Action buttons live in the picture's own header, not
                          the name row below (decided, revised) — two 44px
                          touch targets plus the NPC/folder badges used to
                          share ONE row with the name, and on a narrow card
                          (2 columns on mobile) there was barely anything left
                          for it, routinely down to a single letter before the
                          ellipsis. Overlaid here instead, same hover-reveal
                          mechanics as before (`hover-only-action` still makes
                          them always-visible on a coarse/touch pointer, since
                          there's nothing to hover), each its own small chip
                          so it stays legible over any portrait behind it —
                          the same corner-button look StageRoster's own
                          Resize/Remove/Hide buttons already use. */}
                      <div className="absolute inset-x-0 top-0 flex justify-end gap-1 p-1.5">
                        {role === 'gm' && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setMoveTarget(c);
                            }}
                            title="Move to folder"
                            className="hover-only-action flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-600 bg-zinc-900/80 text-zinc-300 opacity-0 transition hover:border-brand-500 hover:text-brand-300 group-hover:opacity-100"
                          >
                            ⇄
                          </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            remove(c);
                          }}
                          title="Delete character"
                          className="hover-only-action flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-600 bg-zinc-900/80 text-zinc-300 opacity-0 transition hover:border-red-500 hover:text-red-400 group-hover:opacity-100"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 p-3">
                      <span className="min-w-0 flex-1 truncate font-semibold">{c.name}</span>
                      {role === 'gm' && c.character_type === 'npc' && (
                        <span className="shrink-0 panel-cut-sm bg-purple-600/30 px-1.5 text-xs font-bold uppercase text-purple-300">
                          NPC
                        </span>
                      )}
                      {role === 'gm' && c.assigned_to != null && (
                        <span
                          title="Assigned to this player, who controls it"
                          className="max-w-[35%] shrink-0 truncate panel-cut-sm bg-sky-600/30 px-1.5 text-xs text-sky-300"
                        >
                          → {characters.find((pc) => pc.id === c.assigned_to)?.name ?? '?'}
                        </span>
                      )}
                      {path && (
                        <span
                          title={path}
                          className="max-w-[40%] shrink-0 truncate panel-cut-sm bg-zinc-700/50 px-1.5 text-xs text-zinc-400"
                        >
                          📁 {path}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
