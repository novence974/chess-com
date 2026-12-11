import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameReport, MoveAnalysis } from '@arab-chess/analysis';
import { buildProfile, type PlayerGame } from './profile.ts';
import { answer, cardsFromReport, dueCards, MASTERED_BOX, memoryStats } from './memory.ts';
import { progressNotes, trainingPlan } from './plan.ts';

const FEN = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
function mv(ply: number, o: Partial<MoveAnalysis>): MoveAnalysis {
  return {
    ply, mover: ply % 2 ? 'w' : 'b', san: 'Ke2', uci: 'e1e2', fenBefore: FEN, fenAfter: FEN, evalBefore: 0, evalAfter: 0,
    loss: 0, grade: 'best', phase: 'middlegame', bestUci: 'e1e2', bestSan: 'Ke2', bestLine: [], motifs: [], ...o,
  };
}
function report(id: string, moves: MoveAnalysis[], acc: number): GameReport {
  const side = { accuracy: acc, counts: {} as never, acpl: 0, phases: { opening: null, middlegame: acc, endgame: acc - 20 } };
  return { gameId: id, meta: { analyzer: '2.0.0', engine: { name: 'x', version: '1' }, settings: { movetimeMs: 1, multiPv: 1 }, at: 0 }, moves, sides: { w: side, b: side } };
}
const hung = (ply: number) => mv(ply, { grade: 'blunder', loss: 0.4, kind: 'hung-piece', uci: 'e1d1', bestUci: 'e1e2', spentMs: 1000, errorMotifs: [{ kind: 'fork', by: 'c7', targets: ['a8', 'e8'] }] });

test('profile: recurring vs gone problems, phases, motifs, haste', () => {
  const games: PlayerGame[] = [];
  // Ten games: hung pieces in all of them; king-safety only in the first five.
  for (let i = 0; i < 10; i++) {
    const moves = [mv(1, {}), mv(2, {}), hung(3)];
    if (i < 5) moves.push(mv(5, { grade: 'mistake', loss: 0.15, kind: 'king-safety', uci: 'e1f1' }));
    games.push({ report: report(`g${i}`, moves, 60 + i * 2), side: 'w', at: i });
  }
  const p = buildProfile(games);
  assert.equal(p.games, 10);
  const hp = p.weaknesses.find((w) => w.kind === 'hung-piece')!;
  assert.equal(hp.trend, 'persistent');
  assert.equal(p.weaknesses.find((w) => w.kind === 'king-safety')!.trend, 'gone');
  // Skills from the detectors: a blunder weighs 3 per game; king safety stopped.
  const threat = p.skills.find((x) => x.skill === 'threat-awareness')!;
  assert.deepEqual([threat.total, threat.perGame, threat.trend], [30, 3, 'persistent']);
  assert.equal(p.skills[0]!.skill, 'threat-awareness');
  assert.equal(p.skills.find((x) => x.skill === 'king-safety')!.trend, 'gone');
  assert.ok(p.accuracyChange! > 0);
  assert.equal(p.motifs.fork, 10);
  assert.equal(p.hastyShare, 1);
  const notes = progressNotes(p);
  assert.ok(notes.some((n) => n.includes('اختفى')));
  const plan = trainingPlan(p, { total: 0, due: 0, mastered: 0, learning: 0 });
  assert.equal(plan[0]!.type, 'puzzles');
  assert.ok(plan.some((x) => x.type === 'puzzles' && x.theme === 'fork'));
  assert.ok(plan.some((x) => x.type === 'puzzles' && x.theme === 'hanging'));
  assert.ok(plan.some((x) => x.type === 'puzzles' && x.theme === 'endgame'), 'endgame 20 points below middlegame');
});

test('mistake memory: cards, spaced repetition, mastery', () => {
  const r = report('g1', [mv(1, {}), mv(2, { uci: 'e8d8', fenBefore: 'PREV' }), hung(3)], 50);
  const cards = cardsFromReport(r, 'w', 1000);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.fen, 'PREV');
  assert.deepEqual(cards[0]!.moves, ['e8d8', 'e1e2']);
  assert.equal(cardsFromReport(r, 'w', 1000, new Set(['g1:3'])).length, 0);
  let c = cards[0]!;
  assert.equal(dueCards([c], 1000).length, 1);
  c = answer(c, true, 1000);
  assert.equal(c.box, 2);
  assert.equal(dueCards([c], 1000).length, 0, 'not due again today');
  c = answer(c, false, 2000);
  assert.equal(c.box, 1);
  for (let i = 0; i < 5; i++) c = answer(c, true, 3000);
  assert.equal(c.box, MASTERED_BOX);
  assert.equal(memoryStats([c], 1e15).mastered, 1);
  const plan = trainingPlan(buildProfile([]), { total: 3, due: 3, mastered: 0, learning: 3 });
  assert.equal(plan[0]!.type, 'mistakes');
});
