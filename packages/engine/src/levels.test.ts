import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, levelById, chooseHumanMove, candidateValue, seededRandom, thinkDelayMs } from './levels.ts';

const cands = [
  { move: 'e2e4', scoreCp: 40 },
  { move: 'd2d4', scoreCp: 30 },
  { move: 'g1f3', scoreCp: 20 },
  { move: 'f2f3', scoreCp: -60 },
  { move: 'g2g4', scoreCp: -400 },
];
const legal = ['e2e4', 'd2d4', 'g1f3', 'f2f3', 'g2g4', 'a2a3', 'h2h4'];

function histogram(levelId: number, n = 4000) {
  const rnd = seededRandom(levelId * 991);
  const out: Record<string, number> = {};
  for (let i = 0; i < n; i++) { const m = chooseHumanMove(levelById(levelId), cands, legal, rnd)!; out[m] = (out[m] ?? 0) + 1; }
  return out;
}

test('levels are ordered and the human-like levels ask for several lines', () => {
  for (let i = 1; i < LEVELS.length; i++) assert.ok(LEVELS[i]!.approxElo > LEVELS[i - 1]!.approxElo);
  for (const l of LEVELS) if (l.human) assert.ok((l.search.multiPv ?? 1) > 1);
  for (const l of LEVELS) if (l.id >= 7) assert.ok(!l.human);
});

test('mate values order correctly', () => {
  assert.ok(candidateValue({ move: 'a', mate: 1 }) > candidateValue({ move: 'b', mate: 3 }));
  assert.ok(candidateValue({ move: 'a', mate: 3 }) > candidateValue({ move: 'b', scoreCp: 900 }));
  assert.ok(candidateValue({ move: 'a', mate: -5 }) > candidateValue({ move: 'b', mate: -1 }));
});

test('weaker levels spread their choices, stronger ones play the best move more', () => {
  const h1 = histogram(1), h3 = histogram(3);
  assert.ok((h3['e2e4'] ?? 0) > (h1['e2e4'] ?? 0));
  assert.ok((h1['g2g4'] ?? 0) + (h1['a2a3'] ?? 0) + (h1['h2h4'] ?? 0) > (h3['g2g4'] ?? 0) + (h3['a2a3'] ?? 0) + (h3['h2h4'] ?? 0));
  // Level 3 rarely plays the -400 blunder.
  assert.ok((h3['g2g4'] ?? 0) / 4000 < 0.03);
});

test('mate in one is never missed, strong levels play the best move', () => {
  const rnd = seededRandom(1);
  for (let i = 0; i < 200; i++) assert.equal(chooseHumanMove(levelById(1), [{ move: 'd8h4', mate: 1 }, { move: 'a7a6', scoreCp: 0 }], ['d8h4', 'a7a6'], rnd), 'd8h4');
  assert.equal(chooseHumanMove(levelById(7), cands, legal, rnd), 'e2e4');
});

test('think delay is short for forced moves and zero at full strength', () => {
  const rnd = seededRandom(3);
  assert.ok(thinkDelayMs(levelById(3), { legalCount: 1, ply: 20, recapture: false }, rnd) <= 500);
  assert.equal(thinkDelayMs(levelById(8), { legalCount: 30, ply: 20, recapture: false }, rnd), 0);
  const d = thinkDelayMs(levelById(3), { legalCount: 30, ply: 20, recapture: false }, rnd);
  assert.ok(d >= 900 && d <= 2600 * 1.15);
});

test('levels 6, 7 and 8 are separated by more than search time', () => {
  const [l6, l7, l8] = [levelById(6), levelById(7), levelById(8)];
  assert.ok(l6.human && l6.search.multiPv! > 1, 'level 6 still picks among near-best lines');
  assert.ok(!l7.human && l7.search.depth != null, 'level 7 plays its best move at a capped depth');
  assert.ok(!l8.human && l8.search.depth == null, 'level 8 is the uncapped full engine');
  assert.ok(l6.search.movetimeMs! < l7.search.movetimeMs! && l7.search.movetimeMs! < l8.search.movetimeMs!);
  for (const l of LEVELS) assert.ok(l.nameEn.length > 0);
});
