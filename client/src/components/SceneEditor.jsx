import { useEffect, useRef, useState } from 'react';
import { socket } from '../socket.js';
import { fileToSceneBackground, portraitSrc, localPreviewSrc } from '../lib/image.js';
import { cropOf } from '../lib/imageCrop.js';
import { usePictureUpload } from '../lib/usePictureUpload.jsx';
import CroppedImage from './CroppedImage.jsx';
import DialogShell from './DialogShell.jsx';
import { BACKGROUND_FIT_OPTIONS, DEFAULT_BACKGROUND_FIT } from '../lib/backgroundFit.js';
import { getSceneTimestamps } from '../lib/api.js';
import { formatTimestampDate } from '../lib/timestampFormat.js';

// A Scene's editor (Scene tab plan, Phase 4) — double-clicking a row in
// SceneListDrawer opens this; single-clicking it activates the Scene
// instead (see that file's own comment for the split). Structurally the
// same shape as TempNpcEditor: a name field, a picture picker with the crop
// dialog (scenes carries the same crop_* columns a portrait needs — that
// crop is the right-drawer THUMBNAIL only, never what the live stage
// renders), a Background Fit picker, and a delete button. No embedded
// ScenePicturesEditor here — Scene Pictures belong to a Character or a Temp
// NPC, never to a Scene itself.
//
// **Background Fit is per-Scene, not a Settings-page slider (decided).**
// How this Scene's own backdrop art scales inside the stage box is an
// authored property of that art — a battle map's own edges can carry real
// information a Player's device happening to crop away would hide from
// them specifically, with no way for the GM to know or fix it per-viewer —
// so it's edited HERE, alongside the picture itself, and applies
// identically to every viewer (see db.js's own comment on
// scenes.background_fit for the fuller reasoning).
export default function SceneEditor({ scene, onClose }) {
  const [name, setName] = useState(scene.name);
  const [picture, setPicture] = useState(null);
  // **Best Fit, not Cover, for a Scene that has no backdrop yet (decided).**
  // `scenes.background_fit` defaults to 'cover' at the schema level (every
  // Scene needs SOME value, and Cover was the only mode that existed before
  // this setting shipped), so `scene.background_fit` is never actually
  // falsy — reading it straight would always show "Cover" pre-selected,
  // schema default or not. Read only once a backdrop already exists: at
  // that point it's a real choice (the GM's own, or Cover from before this
  // setting existed) and has to be respected as-is, never silently swapped
  // out from under an already-placed backdrop. A Scene with nothing
  // uploaded yet has no real choice to respect, so the picker opens on
  // Best Fit — the mode that shows the whole image regardless of how a
  // GM's own screen happens to be shaped, which is the safer thing to see
  // first the moment there IS something to upload.
  const [backgroundFit, setBackgroundFit] = useState(
    scene.image_url ? scene.background_fit || DEFAULT_BACKGROUND_FIT : 'contain'
  );
  // **Which Timestamp this Scene cues, if any (decided, new).** Activating the
  // Scene plays that beat for the whole table automatically — see
  // `scene:activate` in server/index.js. `''` is the "None" option: the picker
  // always has a value and is always sent, so clearing the cue is a normal save
  // rather than a separate action.
  const [timestampId, setTimestampId] = useState(scene.timestamp_id ?? '');
  const [timestamps, setTimestamps] = useState([]);
  const fileRef = useRef(null);
  // **Scene music (decided):** the Scene's song (Scene and Simple Combat) and
  // the Combat song — a name and a YouTube link, as in the Audio Player. Sent
  // only when changed; an empty link clears it.
  const [songs, setSongs] = useState({ scene: { name: '', url: '' }, combat: { name: '', url: '' } });
  const [songsDirty, setSongsDirty] = useState({ scene: false, combat: false });
  const [songError, setSongError] = useState(null);
  // **One song for Scene and Combat (decided, per Scene):** a single Music
  // field; switching between Scene, Simple Combat and Combat never interrupts it.
  const [combined, setCombined] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/scenes/${scene.id}/music?role=gm`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        if (!alive || !m) return;
        setSongs({ scene: m.scene ?? { name: '', url: '' }, combat: m.combat ?? { name: '', url: '' } });
        setCombined(Boolean(m.combined));
      })
      .catch(console.error);
    const onTitle = ({ url, title }) => {
      if (!title) return;
      setSongs((cur) => {
        const next = { ...cur };
        for (const k of ['scene', 'combat']) if (cur[k].url === url && !cur[k].name.trim()) next[k] = { ...cur[k], name: title };
        return next;
      });
    };
    const onRejected = ({ sceneId, which }) => sceneId === scene.id && setSongError(which);
    socket.on('audio:title', onTitle);
    socket.on('scene:song_rejected', onRejected);
    return () => {
      alive = false;
      socket.off('audio:title', onTitle);
      socket.off('scene:song_rejected', onRejected);
    };
  }, [scene.id]);
  // Turning it on with only a Combat song set makes that the one song; with
  // both set, the Scene song stays (the Combat one is kept for turning it off).
  const toggleCombined = (on) => {
    setCombined(on);
    if (on && !songs.scene.url.trim() && songs.combat.url.trim()) {
      setSongs((cur) => ({ scene: cur.combat, combat: { name: '', url: '' } }));
      setSongsDirty({ scene: true, combat: true });
    }
  };

  const setSong = (which, patch) => {
    setSongs((cur) => ({ ...cur, [which]: { ...cur[which], ...patch } }));
    setSongsDirty((d) => ({ ...d, [which]: true }));
    setSongError(null);
  };

  // GM-only read (403 otherwise), and this editor is only ever reached from the
  // GM's own Scene drawer. Fetched per open rather than held globally: the list
  // is small, and a Timestamp added since this dialog last opened should be
  // pickable without a reload.
  useEffect(() => {
    let alive = true;
    getSceneTimestamps({ role: 'gm' })
      .then((rows) => { if (alive) setTimestamps(Array.isArray(rows) ? rows : []); })
      .catch(console.error);
    return () => { alive = false; };
  }, []);

  const preview = picture
    ? localPreviewSrc(picture)
    : portraitSrc(scene);
  const previewCrop = picture
    ? cropOf({ crop_x: picture.cropX, crop_y: picture.cropY, crop_w: picture.cropW, crop_h: picture.cropH })
    : cropOf(scene);

  const { pick, dialog, busy } = usePictureUpload({
    process: fileToSceneBackground,
    name,
    previewSizes: [
      { label: 'In the drawer', px: 40 },
      { label: 'Full width', px: 320 },
    ],
    onPicked: setPicture,
  });

  const save = (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    socket.emit('scene:update', {
      sceneId: scene.id,
      name: trimmed,
      backgroundFit,
      // Always sent, `null` for None — the server reads `undefined` as "leave
      // it alone", which is not what an untouched-but-present picker means.
      timestampId: timestampId === '' ? null : Number(timestampId),
      ...(songsDirty.scene ? { sceneSong: songs.scene.url.trim() ? songs.scene : null } : {}),
      ...(songsDirty.combat ? { combatSong: songs.combat.url.trim() ? songs.combat : null } : {}),
      musicCombined: combined,
      ...(picture ?? {}),
    });
  };

  // **Copy: the picture and the name, nothing else (decided).** Not the
  // prepared roster, the Notes, the drawings or the Timestamp cue — a copy is a
  // fresh stage wearing the same backdrop. The server shares the artwork rather
  // than storing a second copy of it (scenes.image_source_id), so this costs a
  // row rather than a picture however many times it is used.
  //
  // Closes immediately: the new Scene arrives on `scene:created` and the drawer
  // behind this dialog is where you would go to open it, so leaving this editor
  // open on the ORIGINAL would only be confusing about which one you just made.
  const copy = () => {
    socket.emit('scene:copy', { sceneId: scene.id });
    onClose();
  };

  const remove = () => {
    if (window.confirm(`Delete ${scene.name}? This cannot be undone.`)) {
      socket.emit('scene:delete', { sceneId: scene.id });
      onClose();
    }
  };

  return (
    <DialogShell title={scene.name} onClose={onClose} maxWidth="max-w-sm" portal>
      <form onSubmit={save} className="space-y-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="shrink-0 panel-cut border border-zinc-700 bg-zinc-800 hover:border-brand-600"
            style={{ width: 64, height: 64 }}
            title="Choose a backdrop"
          >
            {preview ? (
              <CroppedImage src={preview} crop={previewCrop} className="h-full w-full panel-cut" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[9px] font-bold uppercase tracking-wide text-zinc-500">
                {busy ? '…' : 'Add backdrop'}
              </span>
            )}
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} />
          {dialog}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            autoFocus
            className="min-h-11 min-w-0 flex-1 panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm outline-none focus:border-brand-500"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Background Fit
          </label>
          <select
            value={backgroundFit}
            onChange={(e) => setBackgroundFit(e.target.value)}
            className="min-h-11 w-full panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm outline-none focus:border-brand-500"
          >
            {BACKGROUND_FIT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Timestamp on activate
          </label>
          <select
            value={timestampId}
            onChange={(e) => setTimestampId(e.target.value)}
            className="min-h-11 w-full panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm outline-none focus:border-brand-500"
          >
            <option value="">None</option>
            {timestamps.map((t) => (
              <option key={t.id} value={t.id}>
                {[t.name, formatTimestampDate(t.date)].filter(Boolean).join(' — ') || `Timestamp ${t.id}`}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] leading-snug text-zinc-500">
            Plays this Timestamp for everyone each time the Scene is activated. The starred
            &ldquo;Current&rdquo; Timestamp is left alone.
          </p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">One song for Scene and Combat</label>
          <div className="flex gap-2" role="radiogroup" aria-label="One song for Scene and Combat">
            {[
              [true, 'On'],
              [false, 'Off'],
            ].map(([v, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={combined === v}
                onClick={() => toggleCombined(v)}
                className={`min-h-9 flex-1 panel-cut-sm border px-3 text-sm font-semibold ${
                  combined === v ? 'border-brand-500 bg-brand-600 text-white' : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-brand-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-snug text-zinc-500">
            On: one Music field, and switching between Scene, Simple Combat and Combat keeps the song playing without a break.
          </p>
        </div>
        {(combined
          ? [['scene', 'Music', 'Plays on loop while this Scene is active — in Scene, Simple Combat and Combat alike, never interrupted by a switch.']]
          : [
              ['scene', 'Scene music', 'Plays on loop while this Scene is active — in Simple Combat too.'],
              ['combat', 'Combat music', 'Plays on loop instead while the Scene is in Combat.'],
            ]
        ).map(([which, label, hint]) => (
          <div key={which}>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</label>
            <input
              value={songs[which].url}
              onChange={(e) => setSong(which, { url: e.target.value })}
              onBlur={(e) => e.target.value.trim() && !songs[which].name.trim() && socket.emit('audio:lookup_title', { url: e.target.value.trim() })}
              placeholder="YouTube link"
              aria-label={`${label}: YouTube link`}
              className="mb-1 min-h-11 w-full panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm outline-none focus:border-brand-500"
            />
            <input
              value={songs[which].name}
              onChange={(e) => setSong(which, { name: e.target.value })}
              placeholder="Song name"
              aria-label={`${label}: name`}
              className="min-h-11 w-full panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm outline-none focus:border-brand-500"
            />
            <p className="mt-1 text-[11px] leading-snug text-zinc-500">
              {songError === which ? <span className="text-red-400">That isn&rsquo;t a YouTube link. </span> : null}
              {hint} It replaces whatever music is playing.
            </p>
          </div>
        ))}
        <button
          type="submit"
          disabled={!name.trim()}
          className="min-h-11 w-full panel-cut-sm bg-brand-600 px-3 text-sm font-semibold hover:bg-brand-500 disabled:opacity-40"
        >
          Save
        </button>
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={copy}
            className="text-xs font-semibold text-zinc-400 hover:text-brand-300"
          >
            Duplicate Scene
          </button>
          <button type="button" onClick={remove} className="text-xs font-semibold text-red-500 hover:text-red-400">
            Delete Scene
          </button>
        </div>
      </form>
    </DialogShell>
  );
}
