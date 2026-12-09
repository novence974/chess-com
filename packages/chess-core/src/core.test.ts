import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChessGame } from './index.ts';

test('opening move and SAN', () => {
  const g = new ChessGame();
  const r = g.move('e2', 'e4');
  assert.equal(r?.san, 'e4');
  assert.equal(g.turn, 'b');
});

test('illegal move returns null', () => {
  const g = new ChessGame();
  assert.equal(g.move('e2', 'e5'), null);
});

test('en passant reports capture square', () => {
  const g = new ChessGame('rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3');
  const r = g.move('d4', 'e3');
  assert.equal(r?.captured, 'p');
  assert.equal(r?.captureSquare, 'e4');
});

test('castling reports rook move', () => {
  const g = new ChessGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const r = g.move('e1', 'g1');
  assert.deepEqual(r?.castle, { rookFrom: 'h1', rookTo: 'f1' });
});

test('promotion and checkmate status', () => {
  const g = new ChessGame('7k/P7/6K1/8/8/8/8/8 w - - 0 1');
  assert.equal(g.isPromotion('a7', 'a8'), true);
  const r = g.move('a7', 'a8', 'q');
  assert.equal(r?.promotion, 'q');
  assert.deepEqual(g.status(), { kind: 'checkmate', winner: 'w' });
});

test('pgn headers and uci history', () => {
  const g = new ChessGame();
  g.move('e2', 'e4'); g.move('e7', 'e5');
  assert.deepEqual(g.historyUci(), ['e2e4', 'e7e5']);
  assert.equal(g.ply, 2);
  const pgn = g.pgn({ Event: 'Arab Chess', Result: '*' });
  assert.match(pgn, /\[Event "Arab Chess"\]/);
  assert.match(pgn, /1\. e4 e5/);
  assert.equal(g.legalMovesUci().length, 29);
});

import { parsePgn, writePgn, premoveTargets, fenError, START_FEN } from './index.ts';

test('pgn round trip with clocks and setup position', () => {
  const pgn = writePgn({ headers: { Event: 'Test', White: 'أ', Black: 'ب', Result: '1-0' }, sans: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'], clocks: [600000, 599000, 590500, null, 580000, 570000, 560000] });
  assert.match(pgn, /^\[Event "Test"\]\n\[Site "\?"\]/);
  assert.match(pgn, /1\. e4 \{ \[%clk 0:10:00\] \}/);
  const p = parsePgn(pgn);
  assert.equal(p.moves.length, 7);
  assert.equal(p.moves[6], 'h5f7');
  assert.equal(p.clocks[2], 591000);
  assert.equal(p.clocks[3], null);
  assert.equal(p.startFen, START_FEN);
  const fen = '4k3/8/8/8/8/8/4P3/4K3 b - - 0 1';
  const q = parsePgn(writePgn({ headers: {}, startFen: fen, sans: ['Kd7', 'e4'] }));
  assert.equal(q.startFen, fen);
  assert.deepEqual(q.moves, ['e8d7', 'e2e4']);
});

test('premove targets ignore blockers and include castling', () => {
  const g = new ChessGame();
  const t = premoveTargets(g.pieces(), 'e1');
  assert.ok(t.includes('g1') && t.includes('c1') && t.includes('e2'));
  assert.equal(premoveTargets(g.pieces(), 'a1').length, 14);
  assert.deepEqual(premoveTargets(g.pieces(), 'e2').sort(), ['d3', 'e3', 'e4', 'f3']);
});

test('fen validation', () => {
  assert.equal(fenError(START_FEN), null);
  assert.notEqual(fenError('nonsense'), null);
});
