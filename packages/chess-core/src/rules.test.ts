import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { parseFen, legalMoves, makeMove, toFen, moveUci, START_FEN, type Position } from './rules.ts';
import { ChessGame, parsePgn } from './index.ts';

const perft = (p: Position, d: number): number => (d === 0 ? 1 : legalMoves(p).reduce((n, m) => n + perft(makeMove(p, m), d - 1), 0));

// Reference counts from the Chess Programming Wiki "Perft Results" page.
test('perft matches the standard reference positions', () => {
  const cases: [string, number, number][] = [
    [START_FEN, 4, 197281],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
    ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
    ['r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', 3, 89890],
  ];
  for (const [fen, depth, n] of cases) assert.equal(perft(parseFen(fen), depth), n, fen);
});

// Seeded random games played side by side with the reference library (a dev-only dependency):
// every legal move list, SAN, FEN and game status must agree.
test('our rules agree with an independent implementation over random games', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let plies = 0;
  for (let g = 0; g < 120; g++) {
    const ours = new ChessGame();
    const ref = new Chess();
    for (let ply = 0; ply < 160; ply++) {
      const a = ours.legalMovesUci().sort();
      const b = ref.moves({ verbose: true }).map((m) => m.lan).sort();
      assert.deepEqual(a, b, ref.fen());
      const st = ours.status();
      const refOver = ref.isGameOver();
      assert.equal(st.kind !== 'playing', refOver, `${ref.fen()} status ${st.kind}`);
      if (st.kind === 'checkmate') assert.ok(ref.isCheckmate());
      if (st.kind === 'draw') {
        const r = st.reason;
        assert.ok(r === 'stalemate' ? ref.isStalemate() : r === 'threefold' ? ref.isThreefoldRepetition() : r === 'insufficient-material' ? ref.isInsufficientMaterial() : ref.isDrawByFiftyMoves(), r);
      }
      if (refOver) break;
      // Prefer captures now and then so games reach endgames and promotions.
      const caps = a.filter((u) => ref.get(u.slice(2, 4) as never));
      const pick = caps.length && rnd() < 0.5 ? caps[Math.floor(rnd() * caps.length)]! : a[Math.floor(rnd() * a.length)]!;
      const r = ours.moveUci(pick)!;
      const m = ref.move({ from: pick.slice(0, 2), to: pick.slice(2, 4), promotion: pick[4] ?? 'q' });
      assert.equal(r.san, m.san);
      assert.equal(r.fenAfter, m.after);
      assert.equal(ours.fen, ref.fen());
      plies++;
    }
  }
  assert.ok(plies > 5000, `played ${plies} plies`);
});

test('PGN reading is lenient like a human reader', () => {
  const p = parsePgn('[Event "x"]\n\n1. e4 {[%clk 0:10:00]} e5 2. Ng1f3 (2. f4 exf4) Nc6 $1 3. Bb5!? a6 4. 0-0 *');
  assert.deepEqual(p.sans, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O']);
  assert.equal(p.clocks[0], 600000);
  assert.throws(() => parsePgn('1. e4 e5 2. Ke3'));
  const promo = parsePgn('[SetUp "1"]\n[FEN "8/P7/8/8/8/8/8/k6K w - - 0 1"]\n\n1. a8Q+ *');
  assert.deepEqual(promo.moves, ['a7a8q']);
  assert.equal(toFen(parseFen(START_FEN)), START_FEN);
  assert.equal(moveUci(legalMoves(parseFen(START_FEN))[0]!).length, 4);
});
