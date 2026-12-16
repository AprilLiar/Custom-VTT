// **The turn board (full automation, phase B — vttprojectplan.md, "Full
// automation").** One row per Stance roll (`dice_marks`): the roll's results,
// numbers added to the pool, and the **placements** — dice and token payments
// laid on Actions, in the order they were placed (client/src/lib/patd/diceBoard.js).
//
// Placing is free to change until **Commit**: the engine (server/engine/
// actions.js) then performs the placed Actions in order, each after a
// snapshot; committed placements are locked, and only the GM can retrieve
// one — which undoes it and every later one (decided).
//
// A roll's board is editable only while it is `active`: from the roll until
// that fighter's turn ends (Next / Previous turn, End Combat).
import { all, one, run } from './db.js';
import { dieFits, gateFor, minusReserved, poolOf, publicBoard, reservedBy, stopChoices, turnActions, costBonus } from '../client/src/lib/patd/diceBoard.js';
import { hasDiceCost, paymentText, planPayment, tokenOptions } from '../client/src/lib/patd/tokenCost.js';
import { controlsCharacter } from './control.js';
import { serialized, shapeFightState } from './combatState.js';
import { patdContent } from './patdContent.js';
import { derivedFor } from './fighterStances.js';
import { activeInterrupt, releaseInterrupt } from './interrupts.js';
import { stanceOfBuild } from '../client/src/lib/patd/build.js';
import { actionUsable, atZero, isSuperMove, superKey, superPair, superTurnKey, superUsable, turnContext } from '../client/src/lib/patd/engine/turn.js';
import { WEIGHT_BY_KEY } from '../client/src/lib/cinematicWeight.js';
import { loadRuntime } from './engine/runtimeStore.js';
import { parseRuntime } from '../client/src/lib/patd/engine/runtime.js';
import { spendPrefs } from '../client/src/lib/patd/engine/damage.js';

const KEEP = 300;
export const readData = (r) => {
  try {
    const d = JSON.parse(r?.data || '{}');
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
};
const shape = (r) => publicBoard(r.roll_id, readData(r), r.active);
// Who acts on a board: its fighter — or, after Heroic Spirit (phase F), the
// ally they gave their turn to (`data.heroic`).
export const actingOn = (row) => {
  const d = readData(row);
  return { combatantId: d.heroic?.combatantId ?? row.combatant_id, characterId: d.heroic?.characterId ?? row.character_id };
};

// Saves a board and tells everyone.
export async function saveBoard(rollId, data, emit) {
  // One trip: the write hands the row back (RETURNING) — the speed work.
  const row = await one('UPDATE dice_marks SET data = ? WHERE roll_id = ? RETURNING *', [JSON.stringify(data), rollId]);
  if (row) emit?.('dice:marks', shape(row));
}

// **After a real Interrupt:** every board of this fight that was interrupted
// now asks its player what of its queue still happens (the review screen).
// Called once no Interrupt is active or waiting. (Inside the write queue.)
export async function markInterruptReview(sceneId, mode, emit) {
  const rows = await all('SELECT dm.* FROM dice_marks dm JOIN combatants cb ON cb.id = dm.combatant_id WHERE cb.scene_id = ? AND cb.mode = ? AND dm.active = 1', [sceneId, mode]);
  for (const r of rows) {
    const d = readData(r);
    if (!d.interrupted || d.review) continue;
    d.review = true;
    await saveBoard(r.roll_id, d, emit);
  }
}

// A new Stance roll: its (empty) board, the only active one for that fighter.
// The Power toggle follows the character's Power setting (decided, revised):
// On for Auto (NPCs by default), Ask for Ask — each hit asks how much — and
// Off for Never.
export async function startRoll({ rollId, combatantId, characterId, results = [], stanceKey = null, battleActions = [], disarmed = false }, emit) {
  await endTurnDice([combatantId], emit);
  const ch = characterId != null ? await one('SELECT character_type FROM characters WHERE id = ?', [characterId]) : null;
  const d = characterId != null ? await derivedFor(characterId) : null;
  const pref = spendPrefs(d?.build?.prefs, ch?.character_type === 'npc').power;
  const power = pref === 'auto' ? true : pref === 'ask' ? 'ask' : false;
  const data = { stanceKey, results, extra: [], placements: [], power, paused: false, committing: false, battleActions, disarmed: Boolean(disarmed) };
  await run('INSERT INTO dice_marks (roll_id, combatant_id, character_id, dice, data, active) VALUES (?, ?, ?, ?, ?, 1)', [
    rollId,
    combatantId,
    characterId,
    results.length,
    JSON.stringify(data),
  ]);
  await run(`DELETE FROM dice_marks WHERE roll_id NOT IN (SELECT roll_id FROM dice_marks ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP})`);
  emit?.('dice:marks', publicBoard(rollId, data, true));
}

// **A reaction board (phase F):** one Reactive Action for a fighter outside
// their turn — only the reactions on offer (by resource), a Chaos token's 4
// in the pool when that is one of them.
export const reactionRollId = (fightId, seq, combatantId) => `react-${fightId}-${seq}-${combatantId}`;
export async function startReaction({ fightId, seq, combatantId, characterId, stanceKey, clusters, fighterName }, emit) {
  const rollId = reactionRollId(fightId, seq, combatantId);
  const existing = await one('SELECT * FROM dice_marks WHERE roll_id = ?', [rollId]);
  if (existing) return rollId;
  const chaos = clusters.some((c) => c.resource === 'chaos');
  const data = { stanceKey, results: [], extra: chaos ? [{ value: 4, source: 'chaos' }] : [], placements: [], power: false, paused: false, committing: false, reaction: { clusters, fighterName } };
  await run('INSERT INTO dice_marks (roll_id, combatant_id, character_id, dice, data, active) VALUES (?, ?, ?, 0, ?, 1)', [rollId, combatantId, characterId, JSON.stringify(data)]);
  emit?.('dice:marks', publicBoard(rollId, data, true));
  return rollId;
}
// The window closed: every reaction board of the fight freezes.
export async function closeReactionBoards(fightId, emit) {
  const rows = await all("SELECT * FROM dice_marks WHERE roll_id LIKE ? AND active = 1", [`react-${fightId}-%`]);
  if (!rows.length) return;
  await run("UPDATE dice_marks SET active = 0 WHERE roll_id LIKE ? AND active = 1", [`react-${fightId}-%`]);
  for (const r of rows) emit?.('dice:marks', { ...shape(r), active: false });
}

// One fighter's open Interrupt boards close (Close, without using them).
export async function closeInterruptBoards(fightId, combatantId, emit) {
  const rows = await all('SELECT * FROM dice_marks WHERE roll_id LIKE ? AND combatant_id = ? AND active = 1', [`react-${fightId}-%`, combatantId]);
  if (!rows.length) return;
  await run('UPDATE dice_marks SET active = 0 WHERE roll_id LIKE ? AND combatant_id = ? AND active = 1', [`react-${fightId}-%`, combatantId]);
  for (const r of rows) emit?.('dice:marks', { ...shape(r), active: false });
}

// Those fighters' turns ended: their boards freeze.
export async function endTurnDice(combatantIds, emit) {
  for (const id of combatantIds) {
    const rows = await all('SELECT * FROM dice_marks WHERE combatant_id = ? AND active = 1', [id]);
    if (!rows.length) continue;
    await run('UPDATE dice_marks SET active = 0 WHERE combatant_id = ? AND active = 1', [id]);
    for (const r of rows) emit?.('dice:marks', { ...shape(r), active: false });
  }
}

// Previous turn stepped back onto this fighter: their latest board is live again.
export async function resumeRoll(combatantId, emit) {
  const r = await one('SELECT * FROM dice_marks WHERE combatant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', [combatantId]);
  if (!r || r.active) return;
  await run('UPDATE dice_marks SET active = 1 WHERE roll_id = ?', [r.roll_id]);
  emit?.('dice:marks', { ...shape(r), active: true });
}

// The fighter's active board, if any (numbers added to the pool land there).
export const activeBoardOf = (combatantId) => one('SELECT * FROM dice_marks WHERE combatant_id = ? AND active = 1 ORDER BY created_at DESC, rowid DESC LIMIT 1', [combatantId]);

// What the fight's engine adds to a fighter's payable state (the QA pass):
// tokens they may spend that aren't theirs (Machine Style's Iron as Power or
// Speed, an Unbreakable ally's), Elder Style's cost reduction and Luck.
// Set by server/triggers.js; (combatant row) → { tokens, costReduction, luck } | null.
let payableHook = null;
export const setPayableHook = (fn) => (payableHook = fn);

// **A fighter's payable state** (tokenCost.js): tokens, current HP, Shield,
// and the enemies in their fight holding their Challenge.
export async function fighterState(combatantId) {
  const row = await one('SELECT * FROM combatants WHERE id = ?', [Number(combatantId)]);
  if (!row) return null;
  const st = shapeFightState(row);
  const fight = await one('SELECT allies, enemies, renegades FROM fights WHERE scene_id = ? AND mode = ?', [row.scene_id, row.mode]);
  let foes = [];
  if (fight) {
    // Everyone on another side (Three Way Battles: two other sides).
    const sides = ['allies', 'enemies', 'renegades'].map((s) => JSON.parse(fight[s] || '[]'));
    const mine = sides.find((ids) => ids.includes(row.id));
    foes = mine ? sides.filter((ids) => ids !== mine).flat() : [];
  }
  const holders = foes.length
    ? await all(
        `SELECT cb.id, COALESCE(c.name, 'Fighter') AS name FROM combatants cb LEFT JOIN characters c ON c.id = cb.character_id
         WHERE cb.challenge_id = ? AND cb.id IN (${foes.map(() => '?').join(',')})`,
        [row.id, ...foes]
      )
    : [];
  const tokens = { ...st.tokens };
  let extra = null;
  try {
    extra = payableHook ? await payableHook(row) : null;
  } catch (err) {
    console.error('payable state', err);
  }
  for (const [k, n] of Object.entries(extra?.tokens ?? {})) if (n > (tokens[k] ?? 0)) tokens[k] = n;
  return {
    row,
    tokens,
    hp: st.hp.current ?? 0,
    shield: st.tokens.shield ?? 0,
    challengeHolders: holders.map((h) => ({ id: h.id, name: h.name })),
    costReduction: extra?.costReduction ?? null,
    luck: extra?.luck ?? 0,
  };
}

// **Super Moves now (batch 4):** what the board needs to say whether this
// fighter's Super Moves can be used — the Round, theirs used this fight, their
// side's this Round and the side's limit (Cinematic Weight).
export async function superStatus(combatantId) {
  const me = await one('SELECT * FROM combatants WHERE id = ?', [Number(combatantId)]);
  const fight = me ? await one('SELECT * FROM fights WHERE scene_id = ? AND mode = ?', [me.scene_id, me.mode]) : null;
  if (!fight) return null;
  const allies = JSON.parse(fight.allies || '[]');
  const side = allies.includes(me.id) ? 'allies' : JSON.parse(fight.renegades || '[]').includes(me.id) ? 'renegades' : 'enemies';
  const rt = await loadRuntime(fight.id);
  const scene = await one('SELECT combat_weight, simple_weight FROM scenes WHERE id = ?', [fight.scene_id]);
  const weight = WEIGHT_BY_KEY[fight.mode === 'simple' ? scene?.simple_weight : scene?.combat_weight] ?? WEIGHT_BY_KEY.middle;
  return { round: fight.round, usedByMe: rt.usage?.[superKey(me.id)] ?? 0, usedThisTurn: rt.usage?.[superTurnKey(me.id)] ?? 0, sideUsed: rt.sides?.[side]?.supersThisRound ?? 0, sideLimit: weight.supers ?? 1 };
}

// The fighter's state minus what uncommitted token placements already promise.
export async function availableState(row, data) {
  const state = await fighterState(actingOn(row).combatantId);
  if (!state) return null;
  const idx = patdContent();
  const reserved = reservedBy(data.placements ?? [], (p) => planPayment(idx.get(p.actionId), p.option, p.answers, state));
  return minusReserved(state, reserved);
}

// **The turn as an Action sees it (phase F):** whose turn it is, from this
// board's fighter's side — for an Action's conditions — and the fight's usage
// counters, for its limits. → { fight, ctx, usage, me } | null
export async function turnStateOf(row) {
  // The fighter, their fight and its Scene's weights in one parallel wave; the
  // runtime rides on the fight row (the speed work: four trips in a row before).
  const id = actingOn(row).combatantId;
  const [me, fight, scene] = await Promise.all([
    one('SELECT * FROM combatants WHERE id = ?', [id]),
    one('SELECT f.* FROM fights f JOIN combatants c ON c.scene_id = f.scene_id AND c.mode = f.mode WHERE c.id = ?', [id]),
    one('SELECT s.combat_weight, s.simple_weight FROM scenes s JOIN combatants c ON c.scene_id = s.id WHERE c.id = ?', [id]),
  ]);
  if (!me || !fight) return null;
  let order = [];
  try {
    order = JSON.parse(fight.turn_order || '[]');
  } catch {
    order = [];
  }
  const activeId = order[fight.turn_index]?.id ?? null;
  const allies = JSON.parse(fight.allies || '[]');
  const renegades = JSON.parse(fight.renegades || '[]');
  const sideOf = (id) => (allies.includes(id) ? 'allies' : renegades.includes(id) ? 'renegades' : 'enemies');
  const rt = parseRuntime(fight.runtime);
  const ctx = turnContext({ actorId: me.id, actorSide: sideOf(me.id), activeId, activeSide: activeId != null ? sideOf(activeId) : null, tokens: shapeFightState(me).tokens });
  // The side's Super Move limit per Round, from the Scene's Cinematic Weight (phase I).
  const weight = WEIGHT_BY_KEY[fight.mode === 'simple' ? scene?.simple_weight : scene?.combat_weight] ?? WEIGHT_BY_KEY.middle;
  return { fight, ctx, usage: rt.usage ?? {}, me, activeId, rt, side: sideOf(me.id), superLimit: weight.supers ?? 1 };
}

// The Actions this roll's turn can use (Basic, the rolled Stance's, always available).
export async function turnActionIds(row, data) {
  // A reaction board offers only the reactions it was opened with.
  if (data.reaction) return new Set((data.reaction.clusters ?? []).flatMap((c) => c.ids));
  const idx = patdContent();
  const d = await derivedFor(actingOn(row).characterId);
  const t = turnActions(d, stanceOfBuild(d, data.stanceKey, idx), idx, data.battleActions);
  // Super Moves too (phase I), paid with a pair of matching numbers.
  return new Set([...t.basic, ...t.personal.flatMap((g) => g.ids), ...(t.supers ?? [])]);
}

// { rollId → public board } for the recent rolls.
export async function listMarks() {
  const rows = await all(`SELECT * FROM dice_marks ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP}`);
  return Object.fromEntries(rows.map((r) => [r.roll_id, shape(r)]));
}

// deps: on, socket, io, triggers (the engine: commit / continue / retrieve)
export function registerDiceMarkHandlers({ on: onRaw, socket, io, triggers = null, emitStageUpdated = null, postCard = null }) {
  const on = (event, handler) => onRaw(event, serialized(handler));
  const emit = (ev, payload) => io.emit(ev, payload);
  const isGm = () => socket.data.identity?.role === 'gm';
  const editableRoll = async (rollId) => {
    const row = await one('SELECT * FROM dice_marks WHERE roll_id = ?', [String(rollId ?? '')]);
    if (!row?.active) return null;
    const v = socket.data.identity;
    return v?.role === 'gm' || controlsCharacter(v, actingOn(row).characterId) ? row : null;
  };
  const refuse = (rollId, error) => socket.emit('dice:pay_failed', { rollId, error });

  // **Place** a die (`die`: pool index) or a token payment (`option`, `answers`)
  // on an Action. Nothing happens until Commit.
  on('board:place', async ({ rollId, die = null, actionId, option = null, answers = {} }) => {
    const row = await editableRoll(rollId);
    if (!row) return;
    const data = readData(row);
    if (data.committing) return refuse(row.roll_id, 'Actions are being performed');
    const idx = patdContent();
    const action = idx.get(String(actionId));
    if (!action || !(await turnActionIds(row, data)).has(action.id)) return refuse(row.roll_id, 'not an Action this turn can use');
    data.placements ??= [];
    // Its own conditions and limits (phase F), and nobody Taken Out acts.
    const ts = await turnStateOf(row);
    if (ts) {
      // Taken Out: only Actions usable while Taken Out (the Mentor's).
      if (atZero(shapeFightState(ts.me).hp) && !action.usableWhileTakenOut) return refuse(row.roll_id, 'Taken Out: no Actions');
      // Dizzy (book p.62): no Actions at all until the end of the turn.
      if (ts.me?.dizzy) return refuse(row.roll_id, 'Dizzy: no Actions until the end of the turn');
      if (ts.fight.movement_phase && !data.reaction) return refuse(row.roll_id, 'wait until everyone has finished moving');
      const pending = data.placements.filter((p) => p.actionId === action.id && !p.committed).length;
      const ok = actionUsable(action, ts.ctx, ts.usage, actingOn(row).combatantId, pending);
      if (!ok.ok) return refuse(row.roll_id, `${action.name}: ${ok.reason}`);
    }
    // Pool indexes already placed (a Super Move takes two).
    const taken = data.placements.flatMap((p) => (p.kind === 'die' ? [p.die] : p.kind === 'super' ? (p.dice ?? []) : []));
    // **A Super Move (phase I, decided: all limits enforced):** the picked
    // number and a free one matching it, both 3+.
    if (isSuperMove(action)) {
      if (data.reaction) return refuse(row.roll_id, 'a Super Move is not a Reactive Action');
      // Stance Contests (decided): no Super Moves in a contest's arena.
      const inArena = await one('SELECT s.contest_id FROM combatants c JOIN scenes s ON s.id = c.scene_id WHERE c.id = ?', [row.combatant_id]);
      if (inArena?.contest_id) return refuse(row.roll_id, 'Super Moves are off in a Stance Contest');
      if (ts) {
        const ok = superUsable({
          move: action,
          round: ts.fight.round,
          usedByMe: ts.usage[superKey(actingOn(row).combatantId)] ?? 0,
          usedThisTurn: ts.usage[superTurnKey(actingOn(row).combatantId)] ?? 0,
          sideUsed: ts.rt?.sides?.[ts.side]?.supersThisRound ?? 0,
          sideLimit: ts.superLimit,
          pending: data.placements.filter((p) => p.kind === 'super' && !p.committed).length,
        });
        if (!ok.ok) return refuse(row.roll_id, `${action.name}: ${ok.reason}`);
      }
      const pair = die != null ? superPair(poolOf(data), Number(die), taken, action) : null;
      if (!pair) return refuse(row.roll_id, `${action.name} needs ${action.cost?.text ? action.cost.text.toLowerCase() : 'two matching numbers, each 3 or higher'}`);
      data.placements.push({ key: `s${pair[0]}`, kind: 'super', die: pair[0], dice: pair, actionId: action.id, threshold: null, stop: null, committed: false });
      return saveBoard(row.roll_id, data, emit);
    }
    if (die != null) {
      const pool = poolOf(data);
      const n = pool.find((p) => p.index === Number(die));
      if (!n) return;
      if (taken.includes(n.index)) return;
      if (!hasDiceCost(action)) return refuse(row.roll_id, `${action.name} is not paid with dice`);
      // A Chaos token's "4" pays only for the reactions it was offered for.
      if (n.source === 'chaos' && !(data.reaction?.clusters ?? []).some((c) => c.resource === 'chaos' && c.ids.includes(action.id))) return refuse(row.roll_id, 'a Chaos token pays for a Reactive Action only');
      // (Elder Style: the number counts one higher against the Action's costs.)
      const elder = costBonus(action, await fighterState(actingOn(row).combatantId));
      // Too low to pay for it (play feedback 8: a 2 went on 4+ Actions).
      if (!dieFits(action, n.value + elder)) return refuse(row.roll_id, `${action.name} costs ${action.cost?.text ?? 'more'} — a ${n.value} can't pay for it`);
      data.placements.push({ key: `d${n.index}`, kind: 'die', die: n.index, actionId: action.id, threshold: gateFor(action, n.value + elder), stop: null, committed: false });
    } else {
      const opt = Number(option);
      if (!tokenOptions(action).some((o) => o.index === opt)) return refuse(row.roll_id, 'no such cost');
      const state = await availableState(row, data);
      const plan = state ? planPayment(action, opt, answers, state) : { error: 'no fighter' };
      if (plan.error) return refuse(row.roll_id, plan.error);
      const n = data.placements.filter((p) => p.kind === 'token').length;
      data.placements.push({ key: `a${n + 1}:${action.id}`, kind: 'token', actionId: action.id, option: opt, answers, threshold: gateFor(action, plan.rating), stop: null, text: paymentText(plan), committed: false });
    }
    await saveBoard(row.roll_id, data, emit);
  });

  on('board:unplace', async ({ rollId, key }) => {
    const row = await editableRoll(rollId);
    if (!row) return;
    const data = readData(row);
    if (data.committing) return;
    const p = (data.placements ?? []).find((x) => x.key === key);
    if (!p || p.committed) return;
    data.placements = data.placements.filter((x) => x.key !== key);
    await saveBoard(row.roll_id, data, emit);
  });

  // Stop at an earlier Gate (decided: tap a lower lit Gate); null: the highest.
  on('board:stop', async ({ rollId, key, stop = null }) => {
    const row = await editableRoll(rollId);
    if (!row) return;
    const data = readData(row);
    const p = (data.placements ?? []).find((x) => x.key === key);
    if (!p || p.committed) return;
    const action = patdContent().get(p.actionId);
    if (stop != null && !stopChoices(action, p.threshold).includes(Number(stop))) return;
    p.stop = stop == null || Number(stop) === p.threshold ? null : Number(stop);
    await saveBoard(row.roll_id, data, emit);
  });

  // The footer's Power toggle: Enhance the placed Actions' hits (phase C).
  // Three ways: false (Off), 'ask' (each hit asks), true (On: as far as allowed).
  on('board:power', async ({ rollId, on: value }) => {
    const row = await editableRoll(rollId);
    if (!row) return;
    const data = readData(row);
    data.power = value === 'ask' ? 'ask' : Boolean(value);
    await saveBoard(row.roll_id, data, emit);
  });

  // **Commit** (and Continue after a pause): the engine performs the placed
  // Actions in order, on the fight's own chain.
  on('board:commit', async ({ rollId }) => {
    const row = await editableRoll(rollId);
    if (!row || !triggers) return;
    // Not during Early or Late Movement (phase D): everyone moves first.
    // The fight of this fighter, in one read (the speed work).
    const fight = await one('SELECT f.id, f.movement_phase, f.scene_id AS scene_id, f.mode AS mode FROM fights f JOIN combatants c ON c.scene_id = f.scene_id AND c.mode = f.mode WHERE c.id = ?', [row.combatant_id]);
    const c = fight ? { scene_id: fight.scene_id, mode: fight.mode } : null;
    if (fight?.movement_phase) return refuse(row.roll_id, 'wait until everyone has finished moving');
    // **The Interrupt lock (decided):** only the interrupter's own board
    // commits while it is up — and committing it drops the lock at once.
    const lock = fight ? activeInterrupt(fight.id) : null;
    if (lock && !(row.roll_id.startsWith('react-') && row.combatant_id === lock.combatantId)) return refuse(row.roll_id, `wait — ${lock.name} is interrupting`);
    // An interrupted queue goes on only through the review (board:resume).
    if (readData(row).interrupted) return refuse(row.roll_id, 'decide first what of your queue still happens');
    if (lock && releaseInterrupt(fight.id, lock.combatantId)) await emitStageUpdated?.();
    triggers.commitBoard(row.roll_id);
  });

  // **After an Interrupt (decided):** the interrupted player keeps all, some
  // or none of their queued Actions. Those dropped come off the board — their
  // dice (and token costs) fully back, nothing done — and the rest resolve in order.
  on('board:resume', async ({ rollId, keep } = {}) => {
    const row = await editableRoll(rollId);
    if (!row || !triggers) return;
    const data = readData(row);
    if (!data.interrupted) return;
    // The fight of this fighter, in one read (the speed work).
    const fight = await one('SELECT f.id, f.scene_id, f.mode, f.scene_id AS scene_id, f.mode AS mode FROM fights f JOIN combatants c ON c.scene_id = f.scene_id AND c.mode = f.mode WHERE c.id = ?', [row.combatant_id]);
    const c = fight ? { scene_id: fight.scene_id, mode: fight.mode } : null;
    if (fight && activeInterrupt(fight.id)) return refuse(row.roll_id, 'wait — the Interrupt is not over yet');
    const kept = new Set((Array.isArray(keep) ? keep : []).map(String));
    const queuedBefore = (data.placements ?? []).filter((p) => !p.committed);
    data.placements = (data.placements ?? []).filter((p) => p.committed || kept.has(String(p.key)));
    const going = data.placements.filter((p) => !p.committed);
    delete data.interrupted;
    delete data.review;
    data.committing = going.length > 0;
    await saveBoard(row.roll_id, data, emit);
    const dropped = queuedBefore.length - going.length;
    const name = (await one('SELECT name FROM characters WHERE id = ?', [actingOn(row).characterId]))?.name ?? 'They';
    await postCard?.('reminder', {
      title: 'After the Interrupt',
      text: !queuedBefore.length ? `${name} carries on.` : going.length === queuedBefore.length ? `${name} goes on with every queued Action.` : going.length ? `${name} goes on with ${going.length} of ${queuedBefore.length} queued Actions; ${dropped} given up (dice back).` : `${name} gives up the ${queuedBefore.length} queued Action${queuedBefore.length === 1 ? '' : 's'} (dice back).`,
      fighters: [{ name }],
      automatic: 'action',
      notice: true,
    });
    if (going.length) triggers.commitBoard(row.roll_id);
  });

  // **Retrieve (GM only, decided):** undo a committed Action and every later one.
  on('board:retrieve', async ({ rollId, key }) => {
    if (!isGm() || !triggers) return;
    const row = await one('SELECT * FROM dice_marks WHERE roll_id = ?', [String(rollId ?? '')]);
    if (!row) return;
    triggers.retrieve(row.roll_id, String(key));
  });
}
