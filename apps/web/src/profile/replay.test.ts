import assert from 'node:assert/strict';
import test from 'node:test';
import { replaySteps, opponentKind, replayDurationMs, plyAtMs, seekMs, squareCentre } from './replay.ts';
import { gameFingerprint, isDuplicateGame, groupPlayers, sideOf, type GameRecord } from './archive.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const base = {
  id: 'g1', names: { w: 'أنا', b: 'محرك العرب · أقصى قوة' }, humans: ['w'] as const,
  mode: 'ai' as const, startFen: START, moves: ['e2e4', 'e7e5', 'g1f3'],
  sans: ['e4', 'e5', 'Nf3'],
  result: { score: '1-0' as const, winner: 'w' as const, reason: 'resign', reasonText: 'استسلام' },
  startedAt: 1000, endedAt: 2000, tc: 'none', tcName: 'بلا ساعة', status: 'pending' as const,
};

test('replay walks every position with all pieces', () => {
  const steps = replaySteps(base);
  assert.equal(steps.length, 4);
  assert.equal(steps[0]!.fen, START);
  assert.match(steps[1]!.fen, /4P3/);
  assert.equal(steps[3]!.san, 'Nf3');
  assert.equal(steps[3]!.mover, 'w');
});

test('opponent kind: bot, friend, online', () => {
  assert.equal(opponentKind({ mode: 'ai' }), 'bot');
  assert.equal(opponentKind({ mode: 'local' }), 'human');
  assert.equal(opponentKind({ mode: 'online' }), 'online');
});

test('auto-save fingerprint dedupes one session, not a rematch', () => {
  const rec = { ...base, humans: ['w' as const] } as unknown as GameRecord;
  const fp = gameFingerprint(rec);
  assert.equal(isDuplicateGame([rec], fp), true);
  assert.equal(isDuplicateGame([rec], gameFingerprint({ ...rec, startedAt: 9999 })), false);
});

test('online game files under the active person, keeping real names', () => {
  const rec = { ...base, mode: 'online', names: { w: 'lichessUser', b: 'rival' },
    owners: { w: 'أنا' } } as unknown as GameRecord;
  const players = groupPlayers([rec]);
  assert.equal(players[0]!.name, 'أنا');
  assert.equal(sideOf(rec, 'أنا'), 'w');
  assert.equal(rec.names.b, 'rival');
});

test('video replay clock starts at zero and seeks 5s/60s clamped', () => {
  assert.equal(replayDurationMs(71), 70000);
  assert.equal(plyAtMs(0, 71), 0);
  assert.equal(plyAtMs(999, 71), 0);
  assert.equal(plyAtMs(1000, 71), 1);
  assert.equal(seekMs(0, 5, 71), 5000);
  assert.equal(seekMs(6500, -5, 71), 1500);
  assert.equal(seekMs(6500, 60, 71), 66500);
  assert.equal(seekMs(6500, -60, 71), 0);
  assert.equal(seekMs(69000, 60, 71), 70000);
});

test('arrow square centres honour orientation', () => {
  assert.deepEqual(squareCentre('a8', 'w'), { x: 50, y: 50 });
  assert.deepEqual(squareCentre('h1', 'w'), { x: 750, y: 750 });
  assert.deepEqual(squareCentre('a8', 'b'), { x: 750, y: 750 });
  assert.deepEqual(squareCentre('e2', 'w'), { x: 450, y: 650 });
});
