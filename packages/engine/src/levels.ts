/**
 * Computer levels and the human-like layer, for محرك العرب (our own engine).
 *
 * The engine lists its best few moves (MultiPV), and weaker levels pick among them with a
 * probability that falls off with how much each move loses, plus an occasional plain oversight.
 * That plays like a weak human (sensible-looking moves, real mistakes) instead of a strong engine
 * that throws pieces away at random. The top levels play the engine's own best move.
 *
 * approxElo values are rough guides until the levels are calibrated with arab-match games.
 *
 * Pure functions only: no engine, no DOM. Tested in levels.test.ts.
 */

export interface LevelSearch {
  depth?: number;
  movetimeMs?: number;
  multiPv?: number;
  elo?: number;
  skill?: number;
}

export interface Level {
  id: number;
  /** Arabic display name. */
  name: string;
  /** Rough playing strength, shown as a guide only. */
  approxElo: number;
  search: LevelSearch;
  /** Present on levels that use the human-like layer. */
  human?: {
    /** Centipawn loss at which a move becomes e^-1 as likely as the best one. Higher = weaker. */
    temperatureCp: number;
    /** Chance per move of an oversight: a random legal move instead of a considered one. */
    oversight: number;
  };
  /** Human-feeling pause before the reply, in ms. */
  thinkMs: [min: number, max: number];
}

export const LEVELS: readonly Level[] = [
  { id: 1, name: 'مبتدئ', approxElo: 400, search: { depth: 3, movetimeMs: 300, multiPv: 8 },
    human: { temperatureCp: 260, oversight: 0.22 }, thinkMs: [700, 1800] },
  { id: 2, name: 'هاوٍ', approxElo: 750, search: { depth: 5, movetimeMs: 400, multiPv: 6 },
    human: { temperatureCp: 140, oversight: 0.1 }, thinkMs: [800, 2200] },
  { id: 3, name: 'لاعب مقهى', approxElo: 1050, search: { depth: 7, movetimeMs: 500, multiPv: 5 },
    human: { temperatureCp: 70, oversight: 0.04 }, thinkMs: [900, 2600] },
  { id: 4, name: 'لاعب نادٍ', approxElo: 1350, search: { depth: 8, movetimeMs: 600, multiPv: 4 },
    human: { temperatureCp: 35, oversight: 0.015 }, thinkMs: [900, 2800] },
  { id: 5, name: 'متقدم', approxElo: 1650, search: { depth: 10, movetimeMs: 800, multiPv: 3 },
    human: { temperatureCp: 18, oversight: 0.005 }, thinkMs: [900, 3000] },
  { id: 6, name: 'خبير', approxElo: 1950, search: { depth: 13, movetimeMs: 1000, multiPv: 2 },
    human: { temperatureCp: 8, oversight: 0 }, thinkMs: [800, 3000] },
  { id: 7, name: 'أستاذ', approxElo: 2300, search: { movetimeMs: 1500 }, thinkMs: [600, 2600] },
  { id: 8, name: 'أقصى قوة', approxElo: 2500, search: { movetimeMs: 2500 }, thinkMs: [0, 0] },
];

export function levelById(id: number): Level {
  return LEVELS.find((l) => l.id === id) ?? LEVELS[2]!;
}

export interface Candidate { move: string; scoreCp?: number; mate?: number }

/** One comparable number per candidate, from the side to move's point of view. */
export function candidateValue(c: Candidate): number {
  if (c.mate != null) return c.mate > 0 ? 100000 - c.mate * 100 : -100000 - c.mate * 100;
  return c.scoreCp ?? 0;
}

/** Deterministic RNG for tests and replays (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pick the move a human of this level would play.
 * `candidates` are the engine's best lines (best first); `legal` every legal UCI move.
 */
export function chooseHumanMove(
  level: Level, candidates: Candidate[], legal: string[], rnd: () => number = Math.random,
): string | null {
  const h = level.human;
  const best = candidates[0];
  if (!h || !best) return best?.move ?? legal[0] ?? null;
  const bestV = candidateValue(best);
  // A forced mate for us is not something even a beginner should miss when it is one move away.
  if (best.mate === 1) return best.move;
  if (legal.length > 1 && rnd() < h.oversight) return legal[Math.floor(rnd() * legal.length)]!;
  const weights = candidates.map((c) => Math.exp(-Math.max(0, bestV - candidateValue(c)) / h.temperatureCp));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rnd() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return candidates[i]!.move;
  }
  return best.move;
}

/**
 * How long the computer "thinks" before moving, in ms, beyond the real search time.
 * Quick when there is only one sensible reply, slower in busy positions.
 */
export function thinkDelayMs(
  level: Level, ctx: { legalCount: number; ply: number; recapture: boolean }, rnd: () => number = Math.random,
): number {
  const [min, max] = level.thinkMs;
  if (max <= 0) return 0;
  if (ctx.legalCount === 1) return Math.min(min, 500);
  // Openings are played from memory, recaptures are near-instant for people.
  let scale = ctx.ply < 8 ? 0.45 : ctx.recapture ? 0.35 : 1;
  if (ctx.legalCount > 35) scale *= 1.15;
  const u = (rnd() + rnd()) / 2; // gentle bell between min and max
  return Math.round(min + (max - min) * u * scale);
}
