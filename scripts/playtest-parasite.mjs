// Playtest: the homebrew Parasite (Attached) and Malignant Style, automated by
// Claude (homebrew/automation.json) on the real engine: Attaching at the start
// of the Parasite's turn, Leech stealing HP from the host, Overtake Body moving
// the host with the Parasite riding along, and the host Taken Out detaching it.
//
//   npm run dev   (or node server/index.js)
//   node scripts/playtest-parasite.mjs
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
gm.emit('scene:create', { name: `PS ${stamp}` });
await sleep(300);
const scene = (await jf('/api/scenes?role=gm')).find((s) => s.name === `PS ${stamp}`);
gm.emit('scene:activate', { sceneId: scene.id });
await sleep(300);
gm.emit('scene:set_mode', { mode: 'combat' });
gm.emit('scene:set_combat_image', { imageData: png(700, 700).toString('base64'), imageMimeType: 'image/png' });
await sleep(400);
const PARA = 'archetype.hb-parasite-1mc5';
const MAL = 'style.hb-malignant-style-bf3v';
const hb = (await jf('/api/homebrew')).items.map((i) => i.id);
check('the committed homebrew is loaded (Parasite, Malignant Style)', [PARA, MAL].every((id) => hb.includes(id)), JSON.stringify(hb));
const para = await jpost('/api/characters', { name: `Para${stamp}`, characterType: 'pc' });
const foe = await jpost('/api/characters', { name: `Foe${stamp}`, characterType: 'npc' });
const ally = await jpost('/api/characters', { name: `Ally${stamp}`, characterType: 'pc' });
gm.emit('build:save', { characterId: para.id, build: { type: 'hero-type.focused', archetypes: [{ id: PARA, variant: 'focused' }], stances: [{ formId: 'form.power', styleId: MAL }], level: 1 } });
gm.emit('build:save', { characterId: foe.id, build: { type: 'character-type.warrior', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] } });
gm.emit('build:save', { characterId: ally.id, build: { type: 'hero-type.focused', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] } });
await sleep(500);
gm.emit('combat_token:place', { ownerType: 'character', ownerId: para.id, col: 3, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: foe.id, col: 4, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: ally.id, col: 8, row: 8 });
await sleep(600);
let st = await jf('/api/stage?role=gm');
const tp = st.combatTokens.find((t) => t.character_id === para.id);
const tf = st.combatTokens.find((t) => t.character_id === foe.id);
const ta = st.combatTokens.find((t) => t.character_id === ally.id);
const stage = async () => (st = await jf('/api/stage?role=gm'));
const tok = (id) => st.combatTokens.find((t) => t.id === id);
const current = () => new Promise((r) => gm.emit('board:current', { mode: 'combat' }, r));
const together = () => tok(tp.id).col === tok(tf.id).col && tok(tp.id).row === tok(tf.id).row;
gm.emit('fight:preset_weight', { mode: 'combat', weight: 'middle', fighters: [tp, tf, ta].map((t) => ({ ref: { combatantId: t.id }, level: 1, ...(t === tf ? { kind: 'warrior' } : {}) })) });
await sleep(300);

console.log('\n--- the Parasite opens: it Attaches ---');
gm.emit('fight:start', { mode: 'combat', allies: [{ combatantId: tp.id }, { combatantId: ta.id }], enemies: [{ combatantId: tf.id }], firstSide: 'allies', opener: { combatantId: tp.id } });
await sleep(3000);
await stage();
check('Focused Parasite: Attached to the creature in range at the start of its turn', tok(tp.id).attached_to === tf.id, JSON.stringify({ a: tok(tp.id).attached_to, f: tf.id }));
check('…and shares its space', together(), JSON.stringify([tok(tp.id).col, tok(tp.id).row, tok(tf.id).col, tok(tf.id).row]));

const board = await current();
const mark = (await jf('/api/dice-marks')).marks[board.payload.roll_id];
const pool = livePool(mark?.data ?? mark ?? {});
console.log('\n--- Overtake Body: the host moves, the Parasite rides along ---');
const before = [tok(tf.id).col, tok(tf.id).row];
const another = pool.find((n) => n.value >= 3);
const used = another?.index;
if (another) {
  answerWith = (q) => (q.kind === 'square' || q.kind === 'space' ? q.options?.find((o) => o.col !== before[0] || o.row !== before[1])?.id : undefined);
  gm.emit('board:place', { rollId: board.payload.roll_id, die: another.index, actionId: 'action.hb-malignant-style-bf3v.x2' });
  await sleep(400);
  gm.emit('board:commit', { rollId: board.payload.roll_id });
  await sleep(2500);
  answerWith = null;
  await stage();
  check('Overtake Body moves the host', tok(tf.id).col !== before[0] || tok(tf.id).row !== before[1], JSON.stringify({ before, now: [tok(tf.id).col, tok(tf.id).row] }));
  check('…and the Parasite stays Attached in its space', tok(tp.id).attached_to === tf.id && together(), JSON.stringify({ a: tok(tp.id).attached_to, p: [tok(tp.id).col, tok(tp.id).row], f: [tok(tf.id).col, tok(tf.id).row] }));
} else console.log('SKIP: no die of 3+ for Overtake Body');

console.log('\n--- Leech: steal HP ---');
const left = livePool(((await jf('/api/dice-marks')).marks[board.payload.roll_id]?.data) ?? {});
const threes = left.filter((n) => n.value >= 3 && n.value < 6 && !n.placed && n.index !== used);
gm.emit('fighter:damage', { ref: { combatantId: tp.id }, amount: 2 });
await sleep(800);
await stage();
const pHp = tok(tp.id).fight.hp.current;
const fHp = tok(tf.id).fight.hp.current;
if (threes.length) {
  answerWith = (q) => (q.options?.some((o) => o.id === 'option-2') ? 'option-2' : undefined);
  gm.emit('board:place', { rollId: board.payload.roll_id, die: threes[0].index, actionId: 'action.hb-parasite-1mc5.x1' });
  await sleep(400);
  gm.emit('board:commit', { rollId: board.payload.roll_id });
  await sleep(2500);
  answerWith = null;
  await stage();
  check('Leech (3+): the host loses 1 HP and the Parasite heals it', tok(tf.id).fight.hp.current === fHp - 1 && tok(tp.id).fight.hp.current === pHp + 1, JSON.stringify({ f: [fHp, tok(tf.id).fight.hp.current], p: [pHp, tok(tp.id).fight.hp.current] }));
} else console.log('SKIP: no second die of 3-5 for Leech');

console.log('\n--- the host is Taken Out: the Parasite lets go ---');
for (let i = 0; i < 4 && tok(tf.id).fight.hp.current + (tok(tf.id).fight.hp.bars - tok(tf.id).fight.hp.broken - 1) > 0; i++) {
  gm.emit('fighter:damage', { ref: { combatantId: tf.id }, amount: 99 });
  await sleep(1500);
  await stage();
}
check('the host leaves play: the Parasite is no longer Attached', tok(tp.id).attached_to == null, JSON.stringify({ a: tok(tp.id).attached_to, hp: tok(tf.id).fight.hp }));
check('…and it stays on the map', tok(tp.id).col != null, JSON.stringify(tok(tp.id)).slice(0, 200));

gm.emit('fight:end', { mode: 'combat' });
await sleep(400);
gm.emit('scene:delete', { sceneId: scene.id });
for (const c of [para, foe, ally]) await fetch(`${BASE}/api/characters/${c.id}`, { method: 'DELETE' });
await sleep(300);
gm.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nall probes passed');
process.exit(failures ? 1 : 0);
