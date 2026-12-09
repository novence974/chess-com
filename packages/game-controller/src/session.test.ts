import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameSession } from './index.ts';

test('take-back against the computer returns to the human turn', () => {
  const g = new GameSession({ mode: 'ai', humanColor: 'w', level: 3 });
  g.play('e2', 'e4'); g.playUci('e7e5');
  assert.equal(g.undoPlies(), 2);
  const removed = g.undo();
  assert.deepEqual(removed.map((m) => m.uci), ['e7e5', 'e2e4']);
  assert.equal(g.moves.length, 0);
  assert.equal(g.turn, 'w');
});

test('take-back when the computer has not answered yet removes one ply', () => {
  const g = new GameSession({ mode: 'ai', humanColor: 'w', level: 3 });
  g.play('e2', 'e4');
  assert.equal(g.undoPlies(), 1);
});

test('human as black cannot take back the computer opening move', () => {
  const g = new GameSession({ mode: 'ai', humanColor: 'b', level: 3 });
  g.playUci('e2e4');
  assert.equal(g.undoPlies(), 0);
  g.play('e7', 'e5'); g.playUci('g1f3');
  assert.equal(g.undoPlies(), 2);
});

test('local play takes back one ply', () => {
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1 });
  g.play('e2', 'e4'); g.play('e7', 'e5');
  assert.equal(g.undoPlies(), 1);
  assert.equal(g.humanMayMove('b'), false);
  g.undo();
  assert.equal(g.humanMayMove('b'), true);
});

test('checkmate result and save/restore round trip', () => {
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1 });
  for (const m of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) assert.ok(g.playUci(m));
  assert.deepEqual(g.result, { score: '0-1', winner: 'b', reason: 'checkmate' });
  assert.equal(g.play('a2', 'a3'), null);
  const back = GameSession.restore(JSON.parse(JSON.stringify(g.save())));
  assert.ok(back);
  assert.equal(back.game.fen, g.game.fen);
  assert.deepEqual(back.result, g.result);
  // Take-back after mate reopens the game.
  back.undo();
  assert.equal(back.over, false);
});

test('resign ends the game and blocks take-back', () => {
  const g = new GameSession({ mode: 'ai', humanColor: 'w', level: 2 });
  g.play('e2', 'e4');
  assert.deepEqual(g.resign('w'), { score: '0-1', winner: 'b', reason: 'resign' });
  assert.equal(g.undoPlies(), 0);
  assert.equal(g.computerToMove, false);
  const pgn = g.pgn({ w: 'You', b: 'Computer' });
  assert.match(pgn, /\[Result "0-1"\]/);
  assert.match(pgn, /\[White "You"\]/);
});

test('restore rejects broken saves', () => {
  assert.equal(GameSession.restore(null), null);
  assert.equal(GameSession.restore({ v: 1, setup: { mode: 'ai', humanColor: 'w', level: 1 }, moves: ['e2e5'] }), null);
  assert.equal(GameSession.restore({ v: 2 }), null);
});

test('clock: starts after the first move, adds increment, flags', () => {
  let t = 0;
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1, tc: '3+2' }, 0, () => t);
  assert.equal(g.clock.running, null);
  t = 5000; g.play('e2', 'e4');
  assert.equal(g.clock.running, 'b');
  assert.equal(g.clock.timeLeft('w'), 180000 + 2000);
  t = 15000; g.play('e7', 'e5');
  assert.equal(g.clock.timeLeft('b'), 180000 - 10000 + 2000);
  t = 15000 + 182000;
  const r = g.checkFlag();
  assert.deepEqual(r, { score: '0-1', winner: 'b', reason: 'timeout' });
  assert.equal(g.undoPlies(), 0);
});

test('clock: no win on time with a lone king', () => {
  let t = 0;
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1, tc: '1+0' }, 0, () => t);
  // Reach a position where black has only a king: load via moves is long, so test canMate directly.
  assert.equal(g.canMate('w'), true);
  g.game.reset('8/8/8/4k3/8/8/8/4K2Q w - - 0 1');
  assert.equal(g.canMate('b'), false);
  assert.equal(g.canMate('w'), true);
  g.game.reset('8/8/8/4k3/8/8/8/4K1N1 w - - 0 1');
  assert.equal(g.canMate('w'), false);
  void t;
});

test('clock: manual press mode waits for the press', () => {
  let t = 0;
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1, tc: '5+0', manualClock: true }, 0, () => t);
  g.play('e2', 'e4');
  assert.equal(g.awaitingPress, 'w');
  assert.equal(g.clock.running, 'w');
  t = 3000;
  assert.equal(g.pressClock('b'), false);
  assert.equal(g.pressClock('w'), true);
  assert.equal(g.clock.running, 'b');
  assert.equal(g.clock.timeLeft('w'), 300000 - 3000);
});

test('clock: take-back restores the clock and save keeps it', () => {
  let t = 0;
  const g = new GameSession({ mode: 'ai', humanColor: 'w', level: 3, tc: '10+0' }, 0, () => t);
  t = 1000; g.play('e2', 'e4');
  t = 4000; g.playUci('e7e5');
  t = 9000;
  g.undo();
  assert.equal(g.clock.timeLeft('w'), 600000);
  assert.equal(g.clock.running, null);
  t = 10000; g.play('d2', 'd4');
  const s = JSON.parse(JSON.stringify(g.save()));
  const back = GameSession.restore(s)!;
  assert.equal(back.setup.tc, '10+0');
  assert.equal(back.clock.isPaused, true);
  assert.ok(Math.abs((back.clock.timeLeft('b') ?? 0) - 600000) < 50);
});

test('per-move timestamps, PGN clocks and FEN start survive save/restore', () => {
  let t = 1_000_000;
  const g = new GameSession({ mode: 'local', humanColor: 'w', level: 1, tc: '5+0', fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' }, t, () => t);
  t += 1500; g.play('e2', 'e4');
  t += 2500; g.play('e8', 'd7');
  assert.deepEqual(g.stamps.map((s) => s.spentMs), [1500, 2500]);
  assert.equal(g.stamps[1]!.clockMs, 5 * 60000 - 2500);
  const pgn = g.pgn({ w: 'A', b: 'B' });
  assert.match(pgn, /\[FEN "4k3\/8\/8\/8\/8\/8\/4P3\/4K3 w - - 0 1"\]/);
  assert.match(pgn, /\[%emt 0:00:03\]/);
  const r = GameSession.restore(JSON.parse(JSON.stringify(g.save())));
  assert.ok(r);
  assert.equal(r.game.fen, g.game.fen);
  assert.equal(r.stamps.length, 2);
});
