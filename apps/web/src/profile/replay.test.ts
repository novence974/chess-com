import assert from 'node:assert/strict';
import test from 'node:test';
import { replaySteps, opponentKind } from './replay.ts';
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
