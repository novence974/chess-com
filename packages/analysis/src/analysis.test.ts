import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMove, legacyQuality, mateFloor } from './classify.ts';
import { accuracy, expectedScore, wdl, whiteCp } from './score.ts';
import { hangingPieces, motifsOfMove } from './tactics.ts';
import { explainMistake, phaseOf, threatStood } from './explain.ts';
import { findingsOf, skillCounts, SKILL_OF } from './findings.ts';
import { analyseGame, ANALYZER_VERSION, type Evaluator, type PositionEval } from './report.ts';
import { summarise, timeInsights } from './insights.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('expected score and WDL are consistent and symmetric', () => {
  assert.equal(expectedScore(0), 0.5);
  assert.ok(expectedScore(300) > 0.7);
  const a = wdl(150), b = wdl(-150);
  assert.ok(Math.abs(a.win - b.loss) < 1e-9);
  assert.ok(Math.abs(a.win + a.draw + a.loss - 1) < 1e-9);
  const d = wdl(0);
  assert.ok(d.draw > d.win && d.draw > 0.3, 'level positions are mostly drawn');
  assert.ok(wdl(0, 0).draw < wdl(0, 1).draw, 'endgames are more decisive');
  assert.deepEqual(wdl(1990), { win: 1, draw: 0, loss: 0 });
});

test('engine scores convert to White POV, mates ordered', () => {
  assert.equal(whiteCp({ scoreCp: 50 }, 'b'), -50);
  assert.ok(whiteCp({ mate: 1 }, 'w')! > whiteCp({ mate: 3 }, 'w')!);
  assert.equal(whiteCp(undefined, 'w'), null);
});

test('accuracy: perfect play is ~100, big losses pull it down', () => {
  assert.ok(accuracy([0, 0, 0])! > 99);
  assert.ok(accuracy([0.3, 0.3])! < 30);
  assert.equal(accuracy([]), null);
});

test('ten grades', () => {
  const base = { mover: 'w' as const, played: 'e2e4', best: 'e2e4' };
  assert.equal(classifyMove({ ...base, before: 30, after: 30, legalMoves: 1 }).grade, 'forced');
  assert.equal(classifyMove({ ...base, before: 30, after: 25, book: true }).grade, 'book');
  assert.equal(classifyMove({ ...base, before: 30, after: 30 }).grade, 'best');
  assert.equal(classifyMove({ ...base, before: 30, after: 30, sacrifice: true }).grade, 'brilliant');
  assert.equal(classifyMove({ ...base, before: 30, after: 30, secondBest: -300 }).grade, 'great');
  const other = { mover: 'w' as const, played: 'a2a3', best: 'e2e4' };
  assert.equal(classifyMove({ ...other, before: 50, after: 30 }).grade, 'excellent');
  assert.equal(classifyMove({ ...other, before: 50, after: 0 }).grade, 'good');
  assert.equal(classifyMove({ ...other, before: 50, after: -40 }).grade, 'inaccuracy');
  assert.equal(classifyMove({ ...other, before: 50, after: -150 }).grade, 'mistake');
  assert.equal(classifyMove({ ...other, before: 50, after: -500 }).grade, 'blunder');
  // Black's point of view: a White-POV rise is Black's loss.
  assert.equal(classifyMove({ mover: 'b', played: 'a7a6', best: 'e7e5', before: -50, after: 500 }).grade, 'blunder');
  // A bad book move is graded on its merits.
  assert.equal(classifyMove({ ...other, before: 50, after: -500, book: true }).grade, 'blunder');
  assert.equal(legacyQuality('great'), 'best');
  assert.equal(legacyQuality('book'), 'good');
});

test('motifs: knight fork on king and rook', () => {
  // White knight e5 jumps to f7: checks the king on h8 and hits the rook on d8.
  const fen = '3r3k/8/8/4N3/8/8/8/6K1 w - - 0 1';
  const ms = motifsOfMove(fen, 'e5f7');
  const fork = ms.find((m) => m.kind === 'fork');
  assert.ok(fork, JSON.stringify(ms));
  assert.deepEqual(new Set(fork.targets), new Set(['d8', 'h8']));
  assert.ok(ms.some((m) => m.kind === 'check'));
});

test('motifs: absolute pin and skewer by a bishop', () => {
  // Bb5 pins the knight on c6 to the king on e8.
  const pin = motifsOfMove('4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', 'f1b5');
  assert.ok(pin.some((m) => m.kind === 'pin' && m.absolute && m.targets[0] === 'c6'), JSON.stringify(pin));
  // Rook to the a-file: checks the king on a5 with the queen on a8 behind it (skewer).
  const sk = motifsOfMove('q7/8/8/k7/8/8/8/1R4K1 w - - 0 1', 'b1a1');
  assert.ok(sk.some((m) => m.kind === 'skewer' && m.targets[0] === 'a5' && m.targets[1] === 'a8'), JSON.stringify(sk));
});

test('motifs: discovered check', () => {
  // The bishop on e4 steps off the e-file: the rook on e1 now checks the king on e8.
  const ms = motifsOfMove('4k3/8/8/8/4B3/8/8/4R1K1 w - - 0 1', 'e4d5');
  assert.ok(ms.some((m) => m.kind === 'discovered-check'), JSON.stringify(ms));
});

test('hanging pieces', () => {
  // Black knight on d4 attacked by the pawn on e3 is hanging (attacked by something cheaper).
  const h = hangingPieces('4k3/8/8/8/3n4/4P3/8/4K3 w - - 0 1', 'b');
  assert.equal(h[0]?.square, 'd4');
  assert.equal(hangingPieces(START, 'w').length, 0);
});

test('phase detection', () => {
  assert.equal(phaseOf(START, 0), 'opening');
  assert.equal(phaseOf('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', 60), 'endgame');
});

/** A scripted evaluator: scores by FEN prefix, default 0, best move given per position. */
function fakeEvaluator(table: Record<string, Partial<PositionEval>>): Evaluator {
  return {
    engine: { name: 'fake', version: 'test' },
    settings: { movetimeMs: 1, multiPv: 1 },
    async evaluate(fen) {
      const key = Object.keys(table).find((k) => fen.startsWith(k));
      const e = key ? table[key]! : {};
      return { eval: e.eval ?? 0, best: e.best ?? '', pv: e.pv ?? (e.best ? [e.best] : []), mate: e.mate, second: e.second };
    },
  };
}

test('full report: versioned, grades, explanation of a hung queen, time insights', async () => {
  // 1.e4 e5 2.Qh5 Nc6 3.Qxf7+?? would be a blunder only if... keep it simple:
  // 1.e4 e5 2.Qg4?? d5?! (engine: Black should play Bxg4? no). Use evals directly.
  const moves = ['e2e4', 'e7e5', 'd1g4', 'd7d5', 'g4c8'];
  const ev = fakeEvaluator({
    [START.split(' ')[0]!]: { eval: 30, best: 'e2e4' },
    'rnbqkbnr/pppppppp/8/8/4P3': { eval: 30, best: 'e7e5' },
    'rnbqkbnr/pppp1ppp/8/4p3/4P3': { eval: 30, best: 'g1f3' },
    'rnbqkbnr/pppp1ppp/8/4p3/4P1Q1': { eval: -900, best: 'd7d5', pv: ['d7d5', 'g4d7'] },
    'rnbqkbnr/ppp2ppp/8/3pp3/4P1Q1': { eval: 900, best: 'g4c8', pv: ['g4c8'] },
  });
  const r = await analyseGame({ gameId: 'g1', startFen: START, moves, spentMs: [1000, 1000, 1200, 800, 900] }, ev);
  assert.equal(r.meta.analyzer, ANALYZER_VERSION);
  assert.deepEqual(r.meta.engine, { name: 'fake', version: 'test' });
  assert.equal(r.moves.length, 5);
  assert.equal(r.moves[0]!.grade, 'best');
  const qg4 = r.moves[2]!;
  assert.equal(qg4.grade, 'blunder');
  assert.ok(qg4.why && qg4.fix, 'blunders are explained');
  assert.equal(r.moves[3]!.mover, 'b');
  assert.ok(r.sides.w.accuracy != null && r.sides.w.counts.blunder === 1);
  const t = timeInsights(r, 'w');
  assert.equal(t.hastyErrors.length, 1);
  const s = summarise(r, 'w');
  assert.ok(s.text.length > 10 && s.recommendations.length >= 1);
});

// Found on a real game played on the site (fixtures/real-game-2026-12-10.pgn, 30.f6?? Ra1#).
test('real game: a move other than the engine choice is never "best"; walking into mate is always an error', () => {
  // Near-equal alternative: excellent, not best.
  assert.equal(classifyMove({ mover: 'w', played: 'g4g5', best: 'e5e1', before: -1194, after: -1200 }).grade, 'excellent');
  // Allowing mate in one from a lost (−18) position: the expected score barely moves, still flagged.
  assert.equal(classifyMove({ mover: 'w', played: 'f5f6', best: 'c1d1', before: -1802, after: -1995 }).grade, 'inaccuracy');
  assert.equal(classifyMove({ mover: 'w', played: 'f5f6', best: 'c1d1', before: -800, after: -1995 }).grade, 'mistake');
  assert.equal(classifyMove({ mover: 'b', played: 'a7a6', best: 'e7e5', before: 100, after: 1990 }).grade, 'blunder');
  // Letting one's own mate go while still winning big.
  assert.equal(classifyMove({ mover: 'b', played: 'a7a6', best: 'e7e5', before: -1990, after: -1200 }).grade, 'inaccuracy');
  assert.equal(mateFloor(300, 1000), null);
});

test('real game: explanations speak from the mover side, with Arabic agreement', () => {
  const START_ = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  // Black's move worsened Black's position: −0.1 → +1.6 for White is +0.1 → −1.6 for Black.
  const x = explainMistake({
    mover: 'b', san: 'e5', uci: 'e7e5', fenBefore: START_, fenAfter: START_, evalBefore: -8, evalAfter: 159, phase: 'opening',
    bestUci: 'e7e6', bestSan: 'e6', bestLine: ['e6'], pvBefore: [], pvAfter: [],
  });
  assert.match(x.why, /\+0\.1.*-1\.6/);
  assert.match(x.fix, /تقييمك.*\+0\.1/);
  // Mate in one: «في نقلة واحدة».
  const m = explainMistake({
    mover: 'w', san: 'f6', uci: 'f5f6', fenBefore: START_, fenAfter: START_, evalBefore: -1802, evalAfter: -1995, mateAfter: -1, phase: 'endgame',
    bestUci: 'c1d1', bestSan: 'Kd1', bestLine: ['Kd1'], pvBefore: [], pvAfter: [], replySan: 'Ra1#',
  });
  assert.equal(m.kind, 'allowed-mate');
  assert.match(m.why, /في نقلة واحدة/);
});

test('detector: a threat that stood before the move and was ignored (real game, 27.h4 after 26...f6)', async () => {
  const { readFileSync } = await import('node:fs');
  const { parsePgn, ChessGame } = await import('@arab-chess/chess-core');
  const p = parsePgn(readFileSync(new URL('./fixtures/real-game-2026-12-10.pgn', import.meta.url), 'utf8'));
  const g = new ChessGame(p.startFen);
  for (const u of p.moves.slice(0, 52)) g.moveUci(u);
  assert.equal(g.turn, 'w');
  assert.equal(threatStood(g.fen, 'h2h4', 'f6e5', 'w'), true, 'the rook on e5 was attacked by f6 and h4 ignored it');
  assert.equal(threatStood(g.fen, 'e5e1', 'f6e5', 'w'), false, 'moving the rook away answers the threat');
  const x = explainMistake({
    mover: 'w', san: 'h4', uci: 'h2h4', fenBefore: g.fen, fenAfter: (() => { const h = new ChessGame(g.fen); h.moveUci('h2h4'); return h.fen; })(),
    evalBefore: -665, evalAfter: -1120, phase: 'endgame', bestUci: 'e5d5', bestSan: 'Rxd5', bestLine: ['Rxd5'],
    pvBefore: [], pvAfter: ['f6e5'], replyUci: 'f6e5', replySan: 'fxe5', prevSan: 'f6',
  });
  assert.equal(x.kind, 'ignored-threat');
  assert.match(x.why, /بعد .*f6.* صار خصمك يهدد القلعة/);
});

test('detector: an opponent error given back is a missed opportunity; findings carry the skill', async () => {
  // 1.e4 e5 2.Nf3 Qh4?? (hangs the queen... to the knight? no: use evals) 3.d3?? gives it back.
  const moves = ['e2e4', 'e7e5', 'g1f3', 'd8h4', 'd2d3'];
  const ev = fakeEvaluator({
    [START.split(' ')[0]!]: { eval: 30, best: 'e2e4' },
    'rnbqkbnr/pppppppp/8/8/4P3': { eval: 30, best: 'e7e5' },
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8': { eval: 30, best: 'g1f3' },
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2': { eval: 30, best: 'b8c6' },
    'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2': { eval: 700, best: 'f3h4', pv: ['f3h4'] },
    'rnb1kbnr/pppp1ppp/8/4p3/4P2q/3P1N2': { eval: 20, best: 'h4f2', pv: ['h4e7'] },
  });
  const r = await analyseGame({ gameId: 'o', startFen: START, moves }, ev);
  const d3 = r.moves[4]!;
  assert.equal(d3.kind, 'missed-opportunity');
  assert.match(d3.why!, /أخطأ خصمك بـ .*Qh4/);
  const fs = findingsOf(r, 'w');
  assert.deepEqual(fs.map((f) => [f.skill, f.kind, f.severity]), [['opportunity', 'missed-opportunity', 3]]);
  assert.equal(fs[0]!.evidence.prev, 'Qh4');
  assert.equal(skillCounts(fs).opportunity, 3);
  assert.equal(SKILL_OF['ignored-threat'], 'threat-awareness');
});

test('analyseGame stops promptly when shouldStop turns true (stop button)', async () => {
  let evaluated = 0;
  const ev: Evaluator = {
    engine: { name: 'fake', version: 'test' },
    settings: { movetimeMs: 1, depth: 1, multiPv: 1 },
    evaluate: async (): Promise<PositionEval> => { evaluated++; return { eval: 0, best: 'e2e4', pv: ['e2e4'] }; },
  };
  await assert.rejects(
    analyseGame({ gameId: 'stop', startFen: START, moves: ['e2e4', 'e7e5', 'g1f3'] }, ev,
      { shouldStop: () => evaluated >= 2 }),
    /stopped/);
  assert.equal(evaluated, 2);
});
