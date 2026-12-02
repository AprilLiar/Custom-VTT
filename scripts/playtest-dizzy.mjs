// Playtest: Dizzy on your own turn (book p.62, "Seeing Stars"): a bar broken
// mid-turn (say by an enemy's Reactive Action) leaves the fighter Dizzy until the end of
// the turn: no Actions at all (queued ones never happen, new ones are refused),
// out of their Stance until their next turn, and Dizzy gone when the turn ends.
// (No more damage while Dizzy.)
//
//   npm run dev   (or node server/index.js)
//   node scripts/playtest-dizzy.mjs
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
const refusals = [];
gm.on('dice:pay_failed', (r) => refusals.push(r.error));
gm.emit('scene:create', { name: `DZ ${stamp}` });
await sleep(300);
const scene = (await jf('/api/scenes?role=gm')).find((s) => s.name === `DZ ${stamp}`);
gm.emit('scene:activate', { sceneId: scene.id });
await sleep(300);
gm.emit('scene:set_mode', { mode: 'combat' });
gm.emit('scene:set_combat_image', { imageData: png(700, 700).toString('base64'), imageMimeType: 'image/png' });
await sleep(400);
const ana = await jpost('/api/characters', { name: `Ana${stamp}`, characterType: 'pc' });
const bo = await jpost('/api/characters', { name: `Bo${stamp}`, characterType: 'npc' });
gm.emit('build:save', { characterId: ana.id, build: { type: 'hero-type.focused', stances: [{ formId: 'form.power', styleId: 'style.heroic' }], level: 1 } });
gm.emit('build:save', { characterId: bo.id, build: { type: 'character-type.warrior', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] } });
await sleep(500);
gm.emit('combat_token:place', { ownerType: 'character', ownerId: ana.id, col: 2, row: 4 });
gm.emit('combat_token:place', { ownerType: 'character', ownerId: bo.id, col: 3, row: 4 });
await sleep(600);
let st = await jf('/api/stage?role=gm');
const ta = st.combatTokens.find((t) => t.character_id === ana.id);
const tb = st.combatTokens.find((t) => t.character_id === bo.id);
const stage = async () => (st = await jf('/api/stage?role=gm'));
const tok = (id) => st.combatTokens.find((t) => t.id === id);
const current = () => new Promise((r) => gm.emit('board:current', { mode: 'combat' }, r));
gm.emit('fight:preset_weight', { mode: 'combat', weight: 'middle', fighters: [ta, tb].map((t) => ({ ref: { combatantId: t.id }, level: 1, ...(t === tb ? { kind: 'warrior' } : {}) })) });
await sleep(300);
gm.emit('fight:start', { mode: 'combat', allies: [{ combatantId: ta.id }], enemies: [{ combatantId: tb.id }], firstSide: 'allies', opener: { combatantId: ta.id } });
await sleep(3000);
await stage();
// Two Health Bars, so the first hit breaks one (not Taken Out).
gm.emit('fighter:add_bar', { ref: { combatantId: ta.id } });
await sleep(500);
await stage();
const board = await current();
const rollId = board.payload.roll_id;
const markOf = async () => { const m = (await jf('/api/dice-marks')).marks[rollId]; return m?.data ?? m ?? {}; };
const pool = livePool(await markOf());
// A Basic Action every fighter has, paid by any die (1+).
const actionId = 'action.system-basic-actions.damage';
console.log(`(Ana's pool: ${pool.map((n) => n.value).join(' ')}; queuing ${actionId})`);
gm.emit('board:place', { rollId, die: pool[0].index, actionId });
await sleep(300);
const queued0 = ((await markOf()).placements ?? []).length;
check('before: an Action can be queued', queued0 === 1, JSON.stringify(refusals));

console.log('\n--- a bar breaks during her own turn ---');
gm.emit('fighter:damage', { ref: { combatantId: ta.id }, amount: tok(ta.id).fight.hp.current });
await sleep(2000);
await stage();
check('she is Dizzy', tok(ta.id).fight.hp.dizzy === true || tok(ta.id).fight.dizzy === true, JSON.stringify(tok(ta.id).fight.hp));
check('…and out of her Stance', tok(ta.id).fight.stance_lost === true, JSON.stringify(tok(ta.id).fight).slice(0, 300));
const hpDizzy = tok(ta.id).fight.hp.current;
gm.emit('fighter:damage', { ref: { combatantId: ta.id }, amount: 3 });
await sleep(1500);
await stage();
check('no damage while Dizzy', tok(ta.id).fight.hp.current === hpDizzy, `${hpDizzy} → ${tok(ta.id).fight.hp.current}`);

gm.emit('board:commit', { rollId });
await sleep(2000);
const placements = (await markOf()).placements ?? [];
check('her queued Action never happens', placements.filter((p) => p.committed).length === 0 && placements.length === 0, JSON.stringify(placements));
refusals.length = 0;
gm.emit('board:place', { rollId, die: pool[1]?.index ?? pool[0].index, actionId });
await sleep(500);
check('a new Action is refused: Dizzy', refusals.some((e) => /Dizzy/.test(e)), JSON.stringify(refusals));

console.log('\n--- the turn ends ---');
gm.emit('fight:next', { mode: 'combat' });
await sleep(2500);
await stage();
check('Dizzy is gone when the turn ends', !tok(ta.id).fight.hp.dizzy && !tok(ta.id).fight.dizzy, JSON.stringify(tok(ta.id).fight.hp));
check('…but she stays out of her Stance until her next turn', tok(ta.id).fight.stance_lost === true, JSON.stringify(tok(ta.id).fight).slice(0, 300));

console.log('\n--- the last bar: Taken Out, and Dizzy too ---');
gm.emit('fighter:damage', { ref: { combatantId: ta.id }, amount: tok(ta.id).fight.hp.current });
await sleep(2000);
await stage();
const out = tok(ta.id).fight;
check('Taken Out on her last bar', out.hp.current === 0 && out.hp.bars - out.hp.broken === 1, JSON.stringify(out.hp));
check('…and Dizzy, out of her Stance (book: "You still become Dizzy even if you were Taken Out")', out.hp.dizzy === true && out.stance_lost === true, JSON.stringify(out).slice(0, 300));

gm.emit('fight:end', { mode: 'combat' });
await sleep(400);
gm.emit('scene:delete', { sceneId: scene.id });
for (const c of [ana, bo]) await fetch(`${BASE}/api/characters/${c.id}`, { method: 'DELETE' });
await sleep(300);
gm.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nall probes passed');
process.exit(failures ? 1 : 0);
