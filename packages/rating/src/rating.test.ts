import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryOf, DEFAULT_RATING, expected, idleRd, isProvisional, rateGame, update } from './index.ts';

test("Glickman's published example: 1464.06 / 151.52 / 0.05999", () => {
  const p = { rating: 1500, rd: 200, vol: 0.06, games: 0 };
  const r = update(p, [
    { opponent: { rating: 1400, rd: 30 }, score: 1 },
    { opponent: { rating: 1550, rd: 100 }, score: 0 },
    { opponent: { rating: 1700, rd: 300 }, score: 0 },
  ]);
  assert.ok(Math.abs(r.rating - 1464.06) < 0.05, String(r.rating));
  assert.ok(Math.abs(r.rd - 151.52) < 0.05, String(r.rd));
  assert.ok(Math.abs(r.vol - 0.05999) < 0.00001, String(r.vol));
  assert.equal(r.games, 3);
});

test('one game: winner up, loser down, zero-sum-ish for equal players, RD shrinks', () => {
  const { white, black } = rateGame(DEFAULT_RATING, DEFAULT_RATING, 1);
  assert.ok(white.rating > 1500 && black.rating < 1500);
  assert.ok(Math.abs(white.rating - 1500 - (1500 - black.rating)) < 1e-6);
  assert.ok(white.rd < 350);
  const d = rateGame(DEFAULT_RATING, DEFAULT_RATING, 0.5);
  assert.ok(Math.abs(d.white.rating - 1500) < 1e-6);
});

test('idle time raises RD; expected score; categories; provisional', () => {
  assert.ok(idleRd(60, 365) > 300);
  assert.equal(idleRd(60, 0), 60);
  assert.ok(Math.abs(expected({ rating: 1500, rd: 50 }, { rating: 1500, rd: 50 }) - 0.5) < 1e-9);
  assert.ok(expected({ rating: 1900, rd: 50 }, { rating: 1500, rd: 50 }) > 0.85);
  assert.equal(categoryOf(60000, 0), 'bullet');
  assert.equal(categoryOf(180000, 2000), 'blitz');
  assert.equal(categoryOf(600000, 0), 'rapid');
  assert.equal(categoryOf(1800000, 20000), 'classical');
  assert.ok(isProvisional(DEFAULT_RATING));
});
