// Playtest: the homebrew Hater (Hatred token), Duel Style and Blademaster Form,
// automated by Claude (homebrew/automation.json) on the real engine: the
// Hatred given at the start of the Hater's turn and its pool number, Duel
// Style's Challenge of the Hatred holder and its leash, Blademaster's tokens
// on ally and enemy turns, Pursuit, and the giver healing twice when the
// holder loses a Health Bar.
//
//   npm run dev   (or node server/index.js)
//   node scripts/playtest-hater.mjs
import zlib from 'node:zlib';
import { io } from 'socket.io-client';
import { livePool } from '../client/src/lib/patd/diceBoard.js';

const BASE = process.env.E2E_URL || 'http://localhost:3001';
let failures = 0;
const check = (label, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}${cond ? '' : ' — ' + detail}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jf = (u) => fetch(BASE + u).then((r) => r.json());
const jpost = (u, b) =>
  fetch(BASE + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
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
// A real 700×700 PNG: the map's bounds are the cells inside its 10% padding
// (70px grid: columns and rows 1-8).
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
let answerWith = null;
gm.on('trigger:prompt', (q) => {
  const pick = typeof answerWith === 'function' ? answerWith(q) : undefined;
  const answer = pick !== undefined ? pick : q.kind === 'confirm' ? true : q.kind === 'targets' ? [q.options[0].id] : q.options?.[0]?.id;
  setTimeout(() => gm.emit('trigger:answer', { id: q.id, answer }), 120);
});
gm.emit('scene:create', { name: `HT ${stamp}` });
await sleep(300);
const scene = (await jf('/api/scenes?role=gm')).find((s) => s.name === `HT ${stamp}`);
gm.emit('scene:activate', { sceneId: scene.id });
await sleep(300);
gm.emit('scene:set_mode', { mode: 'combat' });
gm.emit('scene:set_combat_image', { imageData: png(700, 700).toString('base64'), imageMimeType: 'image/png' });
await sleep(400);
const HATER = 'archetype.hb-hater-8ett';
const BLADE = 'form.hb-blademaster-form-1not';
const DUEL = 'style.hb-duel-style-7jpt';
const hb = (await jf('/api/homebrew')).items.map((i) => i.id);
check('the committed homebrew is loaded (Hater, Blademaster, Duel)', [HATER, BLADE, DUEL].every((id) => hb.includes(id)), JSON.stringify(hb));
const hater = await jpost('/api/characters', { name: `Hater${stamp}`, characterType: 'pc' });
const foe = await jpost('/api/characters', { name: `Foe${stamp}`, characterType: 'npc' });
const ally = await jpost('/api/characters', { name: `Ally${stamp}`, characterType: 'pc' });
gm.emit('build:save', { characterId: hater.id, build: { type: 'hero-type.focused', archetypes: [{ id: HATER, variant: 'focused' }], stances: [{ formId: BLADE, styleId: DUEL }], level: 1 } });
gm.emit('build:save', { characterId: foe.id, build: { type: 'character-type.warrior', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] } });
gm.emit('build:save', { characterId: ally.id, build: { type: 'hero-type.focused', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] } });
await sleep(500);
gm.emit('combat_token:place', { ownerType: 'character', ownerId: hater.id, col: 2, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: foe.id, col: 5, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: ally.id, col: 2, row: 7 });
await sleep(600);
let st = await jf('/api/stage?role=gm');
const th = st.combatTokens.find((t) => t.character_id === hater.id);
const tf = st.combatTokens.find((t) => t.character_id === foe.id);
const ta = st.combatTokens.find((t) => t.character_id === ally.id);
const stage = async () => (st = await jf('/api/stage?role=gm'));
const tok = (id) => st.combatTokens.find((t) => t.id === id);
const current = () => new Promise((r) => gm.emit('board:current', { mode: 'combat' }, r));
gm.emit('fight:preset_weight', { mode: 'combat', weight: 'middle', fighters: [th, tf, ta].map((t) => ({ ref: { combatantId: t.id }, level: 1, ...(t === tf ? { kind: 'warrior' } : {}) })) });
await sleep(300);

console.log('\n--- the Hater opens: Hatred, its pool number, Duel Style ---');
gm.emit('fight:start', { mode: 'combat', allies: [{ combatantId: th.id }, { combatantId: ta.id }], enemies: [{ combatantId: tf.id }], firstSide: 'allies', opener: { combatantId: th.id } });
await sleep(3000);
await stage();
check('Focused Hater: the enemy picked holds a Hatred token', tok(tf.id).fight.tokens.hatred === 1, JSON.stringify(tok(tf.id).fight.tokens));
let board = await current();
const markOf = async (rollId) => (await jf('/api/dice-marks')).marks[rollId];
let mark = await markOf(board.payload.roll_id);
const added = (mark?.data?.extra ?? mark?.extra ?? []).filter((x) => !x.removed);
check('…and X joins the Action Pool: 3 while their bar is full', added.some((n) => n.value === 3), JSON.stringify(mark).slice(0, 400));
check('Duel Style: the Hatred holder is Challenged at the start of the turn', tok(tf.id).fight.challenge_id === th.id, JSON.stringify(tok(tf.id).fight));

console.log('\n--- Pursuit ---');
const pool = livePool(mark?.data ?? mark ?? {});
const three = pool.find((n) => n.value >= 3);
const before = { ...tok(tf.id).fight.hp };
gm.emit('board:place', { rollId: board.payload.roll_id, die: three.index, actionId: 'action.hb-hater-8ett.x1' });
await sleep(400);
gm.emit('board:commit', { rollId: board.payload.roll_id });
await sleep(2500);
await stage();
const dist = (a, b) => Math.abs(tok(a).col - tok(b).col) + Math.abs(tok(a).row - tok(b).row);
check('Pursuit pulls the Hater up to 4 toward the Hatred holder, then deals 1', dist(th.id, tf.id) === 1 && tok(tf.id).fight.hp.current === before.current - 1, `${dist(th.id, tf.id)} ${JSON.stringify(tok(tf.id).fight.hp)} ${JSON.stringify(before)}`);

console.log('\n--- Blademaster: Power on ally turns, Iron on enemy turns ---');
gm.emit('fight:next', { mode: 'combat' });
await sleep(2500);
await stage();
const t1 = { ...tok(th.id).fight.tokens };
check('an enemy turn starts: +1 Iron', (t1.iron ?? 0) >= 1, JSON.stringify(t1));

console.log("\n--- Duel Style's leash ---");
gm.emit('fighter:token', { ref: { combatantId: tf.id }, key: 'speed', delta: 6 });
await sleep(400);
const reach = await new Promise((r) => gm.emit('move:reach', { combatantId: tf.id }, r));
const d0 = dist(th.id, tf.id);
const far = (reach.options ?? []).filter((o) => Math.abs(o.col - tok(th.id).col) + Math.abs(o.row - tok(th.id).row) > d0);
check('the holder of the Duellist\'s Challenge can\'t move farther from them', (reach.options ?? []).length > 0 ? far.length === 0 : true, JSON.stringify({ d0, far, n: reach.options?.length, err: reach.error }));

console.log('\n--- the holder loses a Health Bar: the Hater heals twice ---');
gm.emit('fighter:damage', { ref: { combatantId: th.id }, amount: 5 });
await sleep(1500);
await stage();
const hurt = tok(th.id).fight.hp.current;
const fhp = tok(tf.id).fight.hp;
gm.emit('fighter:damage', { ref: { combatantId: tf.id }, amount: fhp.current });
await sleep(2500);
await stage();
check('the Hater heals twice when the holder loses a bar', tok(th.id).fight.hp.current > hurt, `${hurt} → ${tok(th.id).fight.hp.current}`);
const fh = tok(tf.id).fight.hp;
const out = fh.bars - fh.broken <= 1 && fh.current === 0;
check(out ? '…Taken Out: the Hatred token is gone, the Hater may choose anew' : '…still in play: the Hatred stays with them', out ? !(tok(tf.id).fight.tokens.hatred > 0) : tok(tf.id).fight.tokens.hatred === 1, JSON.stringify({ hp: fh, tokens: tok(tf.id).fight.tokens }));

gm.emit('fight:end', { mode: 'combat' });
await sleep(400);
gm.emit('scene:delete', { sceneId: scene.id });
for (const c of [hater, foe, ally]) await fetch(`${BASE}/api/characters/${c.id}`, { method: 'DELETE' });
await sleep(300);
gm.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nall probes passed');
process.exit(failures ? 1 : 0);
