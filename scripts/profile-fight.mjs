// Wall time of the fight steps players wait on, against a fake network round
// trip (the speed work). Start the server with a fake trip and profiling:
//   DOGFIGHT_FAKE_RTT=50 DOGFIGHT_PROFILE=1 TURSO_DATABASE_URL=file:/tmp/pf.db PORT=3044 node server/index.js
//   FAKE_RTT=50 E2E_URL=http://localhost:3044 node scripts/profile-fight.mjs
import zlib from 'node:zlib';
import { io } from 'socket.io-client';
import { livePool } from '../client/src/lib/patd/diceBoard.js';

const BASE = process.env.E2E_URL || "http://localhost:3001";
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

// ---------------------------------------------------------------- the fight
const stamp = Date.now();
const gm = await connect({ role: 'gm' });
gm.on('trigger:prompt', (q) => {
  const answer = q.kind === 'confirm' ? true : q.kind === 'targets' ? [q.options[0].id] : q.options?.[0]?.id;
  setTimeout(() => gm.emit('trigger:answer', { id: q.id, answer }), 20);
});
const cards = [];
gm.on('chat:card', (c) => cards.push({ at: Date.now(), c }));
let stageAt = 0;
gm.on('stage:updated', () => (stageAt = Date.now()));
const until = async (fn, ms = 120000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t0 > ms) return v; await sleep(100); } };
gm.emit('scene:create', { name: `PF ${stamp}` });
const scene = await until(async () => (await jf('/api/scenes?role=gm')).find((s) => s.name === `PF ${stamp}`));
gm.emit('scene:activate', { sceneId: scene.id });
await sleep(400);
gm.emit('scene:set_mode', { mode: 'combat' });
gm.emit('scene:set_combat_image', { imageData: png(700, 700).toString('base64'), imageMimeType: 'image/png' });
await sleep(600);
const builds = [
  ['Ana', 'pc', { type: 'hero-type.focused', stances: [{ formId: 'form.power', styleId: 'style.heroic' }, { formId: 'form.iron', styleId: 'style.halcyon' }], level: 2 }],
  ['Kai', 'pc', { type: 'hero-type.focused', stances: [{ formId: 'form.speed', styleId: 'style.rocket' }], level: 2 }],
  ['Bo', 'npc', { type: 'character-type.warrior', stances: [{ formId: 'form.power', styleId: 'style.heroic' }] }],
  ['Dee', 'npc', { type: 'character-type.warrior', stances: [{ formId: 'form.iron', styleId: 'style.machine' }] }],
];
const chars = [];
for (const [name, type, build] of builds) {
  const c = await jpost('/api/characters', { name: `${name}${stamp}`, characterType: type });
  gm.emit('build:save', { characterId: c.id, build });
  chars.push(c);
}
await sleep(800);
chars.forEach((c, i) => gm.emit('combat_token:place', { ownerType: 'character', ownerId: c.id, col: 2 + (i % 2) * 3, row: 2 + Math.floor(i / 2) * 3 }));
const toks = await until(async () => {
  const st = await jf('/api/stage?role=gm');
  const t = chars.map((c) => st.combatTokens?.find((x) => x.character_id === c.id));
  return t.every(Boolean) ? t : null;
});
gm.emit('fight:preset_weight', { mode: 'combat', weight: 'middle', fighters: toks.map((t, i) => ({ ref: { combatantId: t.id }, level: 2, ...(i >= 2 ? { kind: 'warrior' } : {}) })) });
await sleep(500);
const current = () => new Promise((r) => gm.emit('board:current', { mode: 'combat' }, r));
const waitFor = async (cond, ms = Number(process.env.WAIT_MS) || 300000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await sleep(20); return Date.now() - t0; };
const time = async (label, fn) => { const t0 = Date.now(); await fn(); const ms = Date.now() - t0; console.log(`${label.padEnd(40)} ${String(ms).padStart(6)} ms   [${t0}..${t0 + ms}]`); return ms; };
await fetch(`${BASE}/api/profile?role=gm&reset=1`).catch(() => {});

console.log(`\n(fake round trip: ${process.env.FAKE_RTT ?? '?'} ms)`);
await time('Start Combat → Ana\'s board is up', async () => {
  gm.emit('fight:start', { mode: 'combat', allies: [{ combatantId: toks[0].id }, { combatantId: toks[1].id }], enemies: [{ combatantId: toks[2].id }, { combatantId: toks[3].id }], firstSide: 'allies', opener: { combatantId: toks[0].id } });
  // A fighter with two Stances picks one at the start of the turn: the first.
  await until(async () => {
    const f = (await jf('/api/stage?role=gm')).fights?.combat;
    if (f?.pending_stance?.stances?.length) gm.emit('fight:choose_stance', { mode: 'combat', stanceId: f.pending_stance.stances[0].id });
    return (await current())?.payload?.roll_id;
  }, 600000);
});
const board = await current();
const rollId = board.payload.roll_id;
const marks = async () => { const m = (await jf('/api/dice-marks')).marks[rollId]; return m?.data ?? m ?? {}; };
// Early Movement: everyone finishes moving first.
await until(async () => {
  const mp = (await jf('/api/stage?role=gm')).fights?.combat?.movement_phase;
  for (const id of mp?.waiting ?? []) gm.emit('move:done', { combatantId: id });
  return !mp;
}, 600000);
const refused = [];
gm.on('dice:pay_failed', (r) => refused.push(r.error));
const pool = livePool(await marks());
const n0 = cards.length;
await time('Basic Movement (gain Speed) → its card', async () => {
  gm.emit('board:place', { rollId, die: pool[0].index, actionId: 'action.system-basic-actions.movement' });
  await sleep(50);
  gm.emit('board:commit', { rollId });
  // Done when the board shows the Action committed (its card follows with it).
  await until(async () => refused.length || ((await marks()).placements ?? []).some((p) => p.committed), Number(process.env.WAIT_MS) || 300000);
  if (refused.length) console.log('  refused:', refused.join('; '));
});
const n1 = cards.length;
await time('End Turn → the next turn is up', async () => {
  const before = (await jf('/api/stage?role=gm')).fights?.combat?.turn_index;
  gm.emit('fight:next', { mode: 'combat' });
  await until(async () => {
    const f = (await jf('/api/stage?role=gm')).fights?.combat;
    if (f?.pending_stance?.stances?.length) gm.emit('fight:choose_stance', { mode: 'combat', stanceId: f.pending_stance.stances[0].id });
    return f?.turn_index !== before && !f?.pending_stance;
  }, 600000);
});
await sleep(3000);
const rep = await fetch(`${BASE}/api/profile?role=gm&rtt=${process.env.FAKE_RTT ?? 50}`).then((r) => r.text()).catch(() => '');
console.log(rep.slice(0, 3000));
gm.emit('fight:end', { mode: 'combat' });
await sleep(300);
gm.emit('scene:delete', { sceneId: scene.id });
for (const c of chars) await fetch(`${BASE}/api/characters/${c.id}`, { method: 'DELETE' });
gm.close();
process.exit(0);
