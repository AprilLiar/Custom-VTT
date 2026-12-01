// The board and movement (client/src/lib/patd/engine/board.js, phase D) and
// the map's bounds from its image (server/imageSize.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionMoveDestinations,
  forcedMoves,
  freeMoveReach,
  isEmpty,
  key,
  landingsOf,
  makeBoard,
  pathCost,
  saveYourselfCost,
  saveYourselfSquares,
  teleportDestinations,
} from '../../client/src/lib/patd/engine/board.js';
import { cellBounds, imageSize } from '../imageSize.js';

const sq = (col, row) => ({ col, row });
const keys = (list) => list.map((x) => key(x.square ?? x)).sort();
const bounds = { colMin: 0, colMax: 9, rowMin: 0, rowMax: 9 };

test('empty and full spaces: Walls and units are full; Rubble, Pits, Traps, Fog are not; Outside is not a space', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 1, row: 0, kind: 'wall' }, { col: 2, row: 0, kind: 'pit_trap' }, { col: 3, row: 0, kind: 'rubble' }], units: [{ id: 7, square: sq(4, 0) }] });
  assert.equal(isEmpty(b, sq(1, 0)), false);
  assert.equal(isEmpty(b, sq(2, 0)), true);
  assert.equal(isEmpty(b, sq(3, 0)), true);
  assert.equal(isEmpty(b, sq(4, 0)), false);
  assert.equal(isEmpty(b, sq(4, 0), [7]), true, 'the mover itself');
  assert.equal(isEmpty(b, sq(-1, 0)), false);
});

test('Free Movement: 1 per lateral step (a diagonal is two), +1 out of a Pit; never through full spaces', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 5, row: 5, kind: 'pit' }, { col: 6, row: 4, kind: 'wall' }, { col: 6, row: 5, kind: 'wall' }, { col: 6, row: 6, kind: 'wall' }] });
  const r = freeMoveReach(b, sq(5, 5), 3);
  assert.equal(r.get('5,4').cost, 2, 'out of the Pit: 1 + 1');
  assert.equal(r.get('4,4').cost, 3, 'diagonal out of the Pit: 2 + 1');
  assert.equal(r.has('7,5'), false, 'Walls block');
  assert.equal(r.has('3,3'), false, 'too far');
  const open = freeMoveReach(makeBoard({ bounds }), sq(0, 0), 2);
  assert.equal(open.get('1,1').cost, 2);
  assert.equal(open.get('2,0').cost, 2);
  assert.equal(open.has('-1,0'), false, 'never Outside');
  assert.equal(pathCost(b, sq(5, 5), [sq(4, 5), sq(3, 4)]), 2 + 2);
  // The diamond grid: a diagonal needs an empty space beside it — no slipping between two Walls.
  const pinch = makeBoard({ bounds, tiles: [{ col: 1, row: 0, kind: 'wall' }, { col: 0, row: 1, kind: 'wall' }] });
  assert.equal(freeMoveReach(pinch, sq(0, 0), 4).has('1,1'), false, 'boxed in by two Walls');
  assert.equal(open.get('1,1').path.length, 2, 'two lateral steps');
  // Weightless: every space 1, a diagonal step too.
  assert.equal(freeMoveReach(makeBoard({ bounds }), sq(0, 0), 1, null, { costPerSpace: 1 }).get('1,1').cost, 1);
});

test('Action Movement: exactly X, no repeats, stops on Rubble or a Pit; "up to" may stop early', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 1, row: 0, kind: 'rubble' }] });
  const exact = actionMoveDestinations(b, sq(0, 0), 2);
  assert.ok(exact.some((d) => key(d.square) === '1,0' && d.path.length === 1), 'Rubble ends the move at once');
  assert.ok(exact.some((d) => key(d.square) === '1,1'), 'a diagonal is two lateral spaces');
  assert.ok(exact.some((d) => key(d.square) === '0,2'));
  assert.ok(!exact.some((d) => key(d.square) === '2,2'), 'a diagonal of 2 is 4 spaces');
  assert.ok(!exact.some((d) => key(d.square) === '0,1'), 'exactly 2 lateral spaces never end next to the start');
  assert.ok(!exact.some((d) => key(d.square) === '0,0'), 'never back onto the start (no repeats)');
  const up = actionMoveDestinations(b, sq(0, 0), 2, true);
  assert.ok(up.some((d) => key(d.square) === '0,1'));
  // Boxed in: only as far as possible.
  const box = makeBoard({ bounds: { colMin: 0, colMax: 1, rowMin: 0, rowMax: 0 } });
  assert.deepEqual(keys(actionMoveDestinations(box, sq(0, 0), 3)), ['1,0']);
});

test('Teleport X: any empty space within Range 1-X, through anything', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 1, row: 0, kind: 'wall' }], units: [{ id: 2, square: sq(2, 0) }] });
  const t = keys(teleportDestinations(b, sq(0, 0), 2));
  assert.ok(t.includes('1,1') && t.includes('0,2'));
  assert.ok(!t.includes('1,0') && !t.includes('2,0') && !t.includes('0,0'));
  assert.ok(!t.includes('2,1') && !t.includes('2,2'), 'the diamond: a diagonal counts 2');
});

test('Push: each space farther; Rubble and Pits stop it; Traps on the way trigger', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 4, row: 5, kind: 'trap' }, { col: 5, row: 5, kind: 'pit' }] });
  const m = forcedMoves(b, sq(3, 5), sq(2, 5), 3);
  const intoPit = m.find((x) => key(x.square) === '5,5');
  assert.equal(intoPit.ends, 'pit');
  assert.deepEqual(intoPit.traps.map(key), ['4,5']);
  assert.ok(m.every((x) => x.path.every((s, i) => Math.abs(s.col - 2) + Math.abs(s.row - 5) === i + 2)), 'each lateral step one farther');
  assert.ok(m.some((x) => x.ends === 'full' && x.path.length === 3));
});

test('World of Cardboard: a push into a Wall smashes it into Rubble and ends there', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 4, row: 5, kind: 'wall' }, { col: 3, row: 4, kind: 'wall' }, { col: 3, row: 6, kind: 'wall' }] });
  const m = forcedMoves(b, sq(3, 5), sq(2, 5), 3);
  assert.ok(m.length && m.every((x) => x.ends === 'wall' && x.path.length === 1), JSON.stringify(m));
  assert.deepEqual(keys(m.map((x) => x.smashed)), ['3,4', '3,6', '4,5']);
});

test('World of Cardboard off (table setting): a Wall stops the push, which may run along it', () => {
  const walls = [{ col: 4, row: 5, kind: 'wall' }, { col: 3, row: 4, kind: 'wall' }, { col: 3, row: 6, kind: 'wall' }];
  const boxed = Object.assign(makeBoard({ bounds, tiles: walls }), { cardboard: false });
  const m = forcedMoves(boxed, sq(3, 5), sq(2, 5), 3);
  assert.ok(m.every((x) => x.ends !== 'wall' && !x.smashed), JSON.stringify(m));
  assert.ok(m.every((x) => x.path.length === 0 || !x.path.some((p) => walls.some((w) => w.col === p.col && w.row === p.row))), 'never into a Wall');
  // One Wall straight ahead: pushed along it instead (each space still farther away).
  const one = Object.assign(makeBoard({ bounds, tiles: [{ col: 4, row: 5, kind: 'wall' }] }), { cardboard: false });
  const along = forcedMoves(one, sq(3, 5), sq(2, 5), 2);
  assert.ok(along.some((x) => x.ends === 'full' && x.path.length === 2), JSON.stringify(along));
  assert.ok(along.every((x) => !x.smashed));
});

test('the Outside: off the edge only from where they started; otherwise they stop at the edge', () => {
  const b = makeBoard({ bounds });
  const off = forcedMoves(b, sq(9, 5), sq(8, 5), 2);
  assert.ok(off.some((x) => x.ends === 'outside' && key(x.from) === '9,5'));
  const narrow = makeBoard({ bounds: { colMin: 0, colMax: 4, rowMin: 4, rowMax: 6 } });
  const stop = forcedMoves(narrow, sq(3, 5), sq(2, 5), 5);
  assert.ok(stop.length && stop.every((x) => x.square && x.ends !== 'outside'), JSON.stringify(stop));
  assert.ok(stop.some((x) => x.ends === 'blocked' && x.square.col === 4), 'they stop at the edge');
});

test('lanes: only the ends lead Outside, never the front or back of a lane', () => {
  const lanes = makeBoard({ bounds: { colMin: 0, colMax: 9, rowMin: 0, rowMax: 1 }, exits: 'cols' });
  // Straight off the front of the lane: no legal space, so they stay put.
  const side = forcedMoves(lanes, sq(4, 0), sq(4, 1), 1);
  assert.ok(!side.some((x) => x.ends === 'outside'), JSON.stringify(side));
  const onMap = forcedMoves(makeBoard({ bounds: { colMin: 0, colMax: 9, rowMin: 0, rowMax: 1 } }), sq(4, 0), sq(4, 1), 1);
  assert.ok(onMap.some((x) => x.ends === 'outside'), 'on the map that edge is the Outside');
  const end = forcedMoves(lanes, sq(9, 0), sq(8, 0), 1);
  assert.ok(end.some((x) => x.ends === 'outside'));
});

test('Pull: each space closer; an adjacent target spins around the puller; units block', () => {
  const b = makeBoard({ bounds, units: [{ id: 1, square: sq(5, 5) }] });
  const m = forcedMoves(b, sq(8, 5), sq(5, 5), 2, { pull: true });
  assert.ok(m.some((x) => key(x.square) === '6,5'));
  const spin = forcedMoves(b, sq(6, 5), sq(5, 5), 1, { pull: true });
  assert.deepEqual(keys(spin), ['5,4', '5,6'], 'the diamond: the spaces next to the puller touching the target');
  const around = forcedMoves(b, sq(6, 5), sq(5, 5), 2, { pull: true });
  assert.ok(around.some((x) => key(x.square) === '4,5'), 'spun all the way round');
  assert.ok(landingsOf(m).every((l) => l.routes.length >= 1));
});

test('Save Yourself: 1 Speed (2 out of a Pit) for one space; from the Outside next to the edge left', () => {
  const b = makeBoard({ bounds, tiles: [{ col: 5, row: 5, kind: 'pit' }] });
  assert.equal(saveYourselfCost(b, sq(5, 5)), 2);
  assert.equal(saveYourselfSquares(b, sq(5, 5)).length, 4, 'one lateral space');
  const fromOut = saveYourselfSquares(b, null, { from: sq(9, 5) });
  assert.ok(fromOut.some((s) => key(s) === '9,5') && fromOut.some((s) => key(s) === '8,5'));
});

test('map bounds from the image: the picture and 2 squares round it', () => {
  assert.deepEqual(cellBounds(1000, 700, { size: 100, offsetX: 0, offsetY: 0 }), { colMin: -2, colMax: 11, rowMin: -2, rowMax: 8 });
  assert.equal(cellBounds(0, 0, { size: 70 }), null);
  const png = Buffer.alloc(24);
  png.set([0x89, 0x50, 0x4e, 0x47], 0);
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  assert.deepEqual(imageSize(png), { width: 640, height: 480 });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), { width: 640, height: 480 });
});
