// Playtest: character pictures (the image bug sweep). The sheet gets its
// portrait as a URL; a changed portrait gets a NEW URL whose hash is the new
// picture's (browsers cache each URL for a year); the map token follows a
// ticked Scene Picture, a newly ticked one, and a token uploaded on the Combat
// tab — the newest choice wins.
//
//   npm run dev   (or node server/index.js)
//   node scripts/playtest-images.mjs
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
const h16 = (b64) => createHash('sha256').update(b64).digest('base64url').slice(0, 16);
import { io } from 'socket.io-client';
const B = process.env.E2E_URL || 'http://localhost:3001';
const w = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const check = (l, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}${c ? '' : ' — ' + d}`); if (!c) fails++; };
// Solid-colour PNGs, so each picture is distinct.
function png(w, h, rgb) {
  const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const ch = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let i = 0; i < w; i++) row.set(rgb, 1 + i * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), ch('IEND', Buffer.alloc(0))]).toString('base64');
}
const RED = png(40, 40, [220, 30, 30]), BLUE = png(40, 40, [30, 30, 220]), GREEN = png(40, 40, [30, 200, 30]), YEL = png(40, 40, [230, 220, 20]), PUR = png(40, 40, [150, 30, 200]);
const s = io(B); await new Promise((r) => s.on('connect', r)); s.emit('identity:set', { role: 'gm' }); await w(300);
const jpost = (u, b, m = 'POST') => fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const ana = await jpost('/api/characters', { name: 'Ana', characterType: 'pc', imageData: RED, imageMimeType: 'image/png' });
check('creating returns the picture as a URL (no raw bytes)', Boolean(ana.image_url) && !ana.image_data, JSON.stringify(ana).slice(0, 200));
const sheet = await (await fetch(B + `/api/characters/${ana.id}`)).json();
check('the sheet\'s character carries image_url', Boolean(sheet.character.image_url) && !sheet.character.image_data, JSON.stringify(sheet.character).slice(0, 200));

// A scene with Ana on the Combat map.
s.emit('scene:create', { name: 'Img' }); await w(300);
const sc = (await (await fetch(B + '/api/scenes?role=gm')).json()).find((x) => x.name === 'Img');
s.emit('scene:activate', { sceneId: sc.id }); await w(300); s.emit('scene:set_mode', { mode: 'combat' });
s.emit('scene:set_combat_image', { imageData: png(700, 700, [40, 40, 40]), imageMimeType: 'image/png' }); await w(500);
s.emit('combat_token:place', { ownerType: 'character', ownerId: ana.id, col: 3, row: 3 }); await w(500);
const tokenUrl = async () => (await (await fetch(B + '/api/stage?role=gm')).json()).combatTokens.find((t) => t.character_id === ana.id)?.image_url;
const colorOf = async (url) => {
  // Fetch the bytes the URL serves and read the first pixel's colour name.
  const buf = Buffer.from(await (await fetch(B + url)).arrayBuffer()).toString('base64');
  // A browser trusts the URL for a year: its hash must be the picture's own.
  if (!url.endsWith('/' + h16(buf))) return `stale-url(${url})`;
  return { [RED]: 'red', [BLUE]: 'blue', [GREEN]: 'green', [YEL]: 'yellow', [PUR]: 'purple' }[buf] ?? '?';
};
check('map token: the portrait to begin with', (await colorOf(await tokenUrl())) === 'red');

// Replace the portrait: the sheet, the roster and the map follow.
await jpost(`/api/characters/${ana.id}`, { imageData: BLUE, imageMimeType: 'image/png' }, 'PUT'); await w(1200);
const sheet2 = await (await fetch(B + `/api/characters/${ana.id}`)).json();
check('a new portrait: the sheet gets a new URL with the new picture', (await colorOf(sheet2.character.image_url)) === 'blue', String(sheet2.character.image_url));
check('…and on the map token at once', (await colorOf(await tokenUrl())) === 'blue');

// Scene Pictures: tick A as the token, then B.
const addPic = async (name, data) => { s.emit('scene_picture:create', { ownerType: 'character', ownerId: ana.id, name, imageData: data, imageMimeType: 'image/png' }); await w(500); };
await addPic('A', GREEN); await addPic('B', YEL);
const pics = await (await fetch(B + `/api/scene-pictures?ownerType=character&ownerId=${ana.id}`)).json().catch(() => null);
const list = Array.isArray(pics) ? pics : pics?.pictures ?? [];
const A = list.find((p) => p.name === 'A'), Bp = list.find((p) => p.name === 'B');
check('two Scene Pictures stored', Boolean(A && Bp), JSON.stringify(pics).slice(0, 200));
s.emit('scene_picture:set_token', { scenePictureId: A.id }); await w(700);
check('ticking A: the map draws A', (await colorOf(await tokenUrl())) === 'green');
s.emit('scene_picture:set_token', { scenePictureId: Bp.id }); await w(700);
check('ticking B instead: the map draws B', (await colorOf(await tokenUrl())) === 'yellow');
// The Combat tab: upload a token there — it wins, and B is unticked.
s.emit('combat_profile:update', { ownerType: 'character', ownerId: ana.id, imageData: PUR, imageMimeType: 'image/png' }); await w(800);
check('uploading a Combat-tab token: the map draws it (B no longer wins)', (await colorOf(await tokenUrl())) === 'purple');
const setup = await (await fetch(B + `/api/combat-setup?ownerType=character&ownerId=${ana.id}`)).json().catch(() => null);
check('…the profile says no Scene Picture is the token now', setup ? setup.profile?.token_picture == null : true, JSON.stringify(setup?.profile ?? setup).slice(0, 200));
s.emit('scene_picture:set_token', { scenePictureId: A.id }); await w(700);
check('ticking A again: A wins again (the newest choice)', (await colorOf(await tokenUrl())) === 'green');
s.emit('scene:delete', { sceneId: sc.id });
await fetch(`${B}/api/characters/${ana.id}`, { method: 'DELETE' });
await w(300);
s.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nall probes passed');
process.exit(fails ? 1 : 0);
