// Playtest: the sweep's turn-flow decisions — a movement phase skips a Speed
// holder with nowhere to go, an idle mover is Done after the idle time (any
// move restarts it), and one Reactive Action per character per active Action.
//
// Run the server with a short idle time so this doesn't wait 20 s:
//   DOGFIGHT_MOVE_IDLE_MS=3000 node server/index.js
//   node scripts/playtest-sweep-flow.mjs
import zlib from 'node:zlib';
import { io } from 'socket.io-client';

const BASE = process.env.E2E_URL || 'http://localhost:3001';
const IDLE = Number(process.env.DOGFIGHT_MOVE_IDLE_MS) || 3000;
let failures = 0;
const check = (label, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}${cond ? '' : ' — ' + detail}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jf = (u) => fetch(BASE + u).then((r) => r.json());
const jpost = (u, b) => fetch(BASE + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const bail = (err) => {
  console.log(`FAIL: setup could not complete — ${err?.message ?? err}`);
  console.log('\n1 FAILURE(S)');
  process.exit(1);
};
process.on('unhandledRejection', bail);
process.on('uncaughtException', bail);
const connect = async (identity) => {
  const s = io(BASE);
  await new Promise((r) => s.on('connect', r));
  s.emit('identity:set', identity);
  await sleep(300);
  return s;
};
function png(w, h) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3, 0x30);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const stamp = Date.now();
const gm = await connect({ role: 'gm' });
const cards = [];
gm.on('chat:card', (c) => cards.push(c));
let holdTargets = false;
const held = [];
gm.on('trigger:prompt', (q) => {
  if (holdTargets && q.kind === 'targets') return held.push(q);
  const answer = q.kind === 'confirm' ? false : q.kind === 'targets' ? [q.options[0].id] : q.kind === 'square' && q.minimum === 0 ? [] : q.options?.[0]?.id;
  setTimeout(() => gm.emit('trigger:answer', { id: q.id, answer }), 120);
});
// Walls stay walls (World of Cardboard would let a move smash through).
const settings = await jf('/api/table-settings').catch(() => ({}));
gm.emit('table_settings:set', { worldOfCardboard: false });
gm.emit('scene:create', { name: `SW ${stamp}` });
await sleep(300);
const scene = (await jf('/api/scenes?role=gm')).find((s) => s.name === `SW ${stamp}`);
gm.emit('scene:activate', { sceneId: scene.id });
await sleep(300);
gm.emit('scene:set_mode', { mode: 'combat' });
gm.emit('scene:set_combat_image', { imageData: png(700, 700).toString('base64'), imageMimeType: 'image/png' });
await sleep(400);
const ana = await jpost('/api/characters', { name: `SWAna${stamp}`, characterType: 'pc' });
const dee = await jpost('/api/characters', { name: `SWDee${stamp}`, characterType: 'pc' });
const cy = await jpost('/api/characters', { name: `SWCy${stamp}`, characterType: 'pc' });
const bo = await jpost('/api/characters', { name: `SWBo${stamp}`, characterType: 'npc' });
const p = await connect({ role: 'player', characterId: ana.id });
// Ana: Blaster + Swift (Swift Strike: a Reactive Action for 2 Iron on enemy turns).
gm.emit('build:save', { characterId: ana.id, build: { type: 'hero-type.focused', stances: [{ formId: 'form.blaster', styleId: 'style.swift' }] } });
for (const c of [dee, cy]) gm.emit('build:save', { characterId: c.id, build: { type: 'hero-type.focused', stances: [{ formId: 'form.power', styleId: 'style.halcyon' }] } });
gm.emit('build:save', { characterId: bo.id, build: { type: 'character-type.warrior', stances: [{ formId: 'form.power', styleId: 'style.halcyon' }] } });
await sleep(400);
gm.emit('combat_token:place', { ownerType: 'character', ownerId: ana.id, col: 3, row: 3 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: dee.id, col: 4, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: bo.id, col: 4, row: 3 });
// Cy stands walled in on every side.
gm.emit('combat_token:place', { ownerType: 'character', ownerId: cy.id, col: 7, row: 7 });
for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) if (dc || dr) gm.emit('map_tile:place', { mode: 'combat', col: 7 + dc, row: 7 + dr, kind: 'wall' });
await sleep(800);
let st = await jf('/api/stage?role=gm');
const tokOf = (id) => st.combatTokens.find((t) => t.character_id === id);
const [ta, td, tc, tb] = [tokOf(ana.id), tokOf(dee.id), tokOf(cy.id), tokOf(bo.id)];
gm.emit('fight:preset_weight', { mode: 'combat', weight: 'middle', fighters: [ta, td, tc].map((t) => ({ ref: { combatantId: t.id }, level: 1 })).concat([{ ref: { combatantId: tb.id }, level: 1, kind: 'warrior' }]) });
await sleep(300);
const stage = async () => (st = await jf('/api/stage?role=gm'));
const phase = () => st.fights.combat.movement_phase;
const marks = async () => (await jf('/api/dice-marks')).marks;
const DAMAGE = 'action.system-basic-actions.damage';
const SWIFT = 'action.style-swift.swift-strike';

console.log('\n--- a movement phase: the stuck are skipped, the idle are Done ---');
gm.emit('fight:start', { mode: 'combat', allies: [ta, td, tc].map((t) => ({ combatantId: t.id })), enemies: [{ combatantId: tb.id }], firstSide: 'allies', opener: { combatantId: ta.id } });
await sleep(1800);
// Speed for Ana and Cy (their End Phase discards 3), then Bo's turn.
for (const t of [ta, tc]) gm.emit('fighter:token', { ref: { combatantId: t.id }, key: 'speed', delta: 6 });
await sleep(300);
// Whoever's turn it is now (Ana opened; her turn may have passed to an ally).
let opened = 0;
for (let i = 0; i < 5; i++) {
  await stage();
  if (st.fights.combat.order[st.fights.combat.turn_index]?.id === tb.id) break;
  if (phase()) gm.emit('move:skip', { mode: 'combat' });
  await sleep(400);
  gm.emit('fight:next', { mode: 'combat' });
  opened = Date.now();
  await sleep(1200);
}
await stage();
check("it is Bo's turn", st.fights.combat.order[st.fights.combat.turn_index]?.id === tb.id, JSON.stringify(st.fights.combat.order));
await stage();
check('Early Movement waits for Ana only: walled-in Cy is Done at once', phase()?.kind === 'early' && phase().waiting.join() === String(ta.id), JSON.stringify(phase()));
check('…and the phase carries her idle deadline', Number(phase()?.idle?.[ta.id]) > Date.now(), JSON.stringify(phase()?.idle));
// Opening the move picker restarts her time.
await sleep(Math.max(0, opened + IDLE * 0.7 - Date.now()));
const touched = Date.now();
await new Promise((r) => p.emit('move:reach', { combatantId: ta.id }, r));
await sleep(Math.max(0, opened + IDLE + 400 - Date.now()));
await stage();
check('…a move restarts her time: still waiting past the first deadline', phase()?.waiting.includes(ta.id), JSON.stringify(phase()));
await sleep(Math.max(0, touched + IDLE + 900 - Date.now()));
await stage();
check('…idle for the whole time: she is Done and the phase is over', !phase(), JSON.stringify(phase()));

console.log('\n--- one Reactive Action per active Action ---');
for (const t of [ta, tc]) gm.emit('fighter:token', { ref: { combatantId: t.id }, key: 'speed', delta: -6 });
gm.emit('fighter:token', { ref: { combatantId: ta.id }, key: 'iron', delta: 4 });
await sleep(400);
const boRoll = cards.filter((c) => c.kind === 'stance_roll').at(-1).payload.roll_id;
gm.emit('board:place', { rollId: boRoll, die: 0, actionId: DAMAGE });
gm.emit('board:place', { rollId: boRoll, die: 1, actionId: DAMAGE });
await sleep(400);
for (const x of (await marks())[boRoll].placements) if (x.threshold > 1) gm.emit('board:stop', { rollId: boRoll, key: x.key, stop: 1 });
await sleep(300);
// Two heroes in reach: his first attack asks its target — held, so it is resolving.
holdTargets = true;
gm.emit('board:commit', { rollId: boRoll });
await sleep(1500);
const queued = await new Promise((r) => p.emit('react:open', { combatantId: ta.id }, r));
check('Ana presses Interrupt during his first Action: queued', queued.queued === true, JSON.stringify(queued));
holdTargets = false;
for (const q of held.splice(0)) {
  gm.emit('trigger:answer', { id: q.id, answer: [String(td.id)] });
  await sleep(600);
}
await sleep(2500);
const board = await new Promise((r) => p.emit('react:open', { combatantId: ta.id }, r));
check('…her Interrupt board opens after it', Boolean(board.payload?.roll_id), JSON.stringify(board));
p.emit('board:place', { rollId: board.payload.roll_id, actionId: SWIFT, option: 0, answers: { split: { iron: 2 } } });
await sleep(300);
p.emit('board:commit', { rollId: board.payload.roll_id });
await sleep(2500);
const second = await new Promise((r) => p.emit('react:open', { combatantId: ta.id }, r));
check('a second Interrupt on the same active Action is refused, and says why', /one Reactive Action per active Action/.test(second.error ?? ''), JSON.stringify(second));
const br = (await marks())[boRoll];
gm.emit('board:resume', { rollId: boRoll, keep: br.placements.filter((x) => !x.committed).map((x) => x.key) });
await sleep(3000);
const later = await new Promise((r) => p.emit('react:open', { combatantId: ta.id }, r));
check('…after his next Action the limit no longer applies', !/one Reactive Action/.test(later.error ?? ''), JSON.stringify(later));
if (later.payload) p.emit('react:pass', { combatantId: ta.id });
await sleep(300);

gm.emit('fight:end', { mode: 'combat' });
await sleep(300);
gm.emit('table_settings:set', { worldOfCardboard: settings?.worldOfCardboard !== false });
gm.emit('scene:delete', { sceneId: scene.id });
await sleep(300);
for (const c of [ana, dee, cy, bo]) await fetch(`${BASE}/api/characters/${c.id}`, { method: 'DELETE' });
gm.close();
p.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nall probes passed');
process.exit(failures ? 1 : 0);
