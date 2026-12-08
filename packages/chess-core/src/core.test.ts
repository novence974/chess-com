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
