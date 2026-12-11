/**
 * Move classification (doc 2.2): the ten grades of شطرنج العرب. A grade depends on the
 * expected score the move gave away, whether it was forced, whether it is opening theory,
 * whether it was the only good move (Great), and whether it was a sound sacrifice (Brilliant).
 *
 * Thresholds are expected-score points (0..1), kept in one table so calibration on real games
 * changes numbers, not code.
 */
import { expectedScore, isMateScore } from './score.ts';

export type Grade =
  | 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book' | 'forced'
  | 'inaccuracy' | 'mistake' | 'blunder';

export const GRADES: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'blunder'];

export const GRADE_AR: Record<Grade, string> = {
  brilliant: 'نقلة عبقرية', great: 'نقلة عظيمة', best: 'أفضل نقلة', excellent: 'ممتازة', good: 'جيدة',
  book: 'نظرية افتتاحية', forced: 'إجبارية', inaccuracy: 'عدم دقة', mistake: 'خطأ', blunder: 'خطأ فادح',
};

export const GRADE_BADGE: Record<Grade, string> = {
  brilliant: '!!', great: '!', best: '★', excellent: '✓✓', good: '✓', book: '📖', forced: '□',
  inaccuracy: '?!', mistake: '?', blunder: '??',
};

export const isError = (g: Grade) => g === 'inaccuracy' || g === 'mistake' || g === 'blunder';

/** Upper bounds of expected-score loss for each grade of a non-best move. */
export const THRESHOLDS = {
  /** Counts as the best move even if the engine preferred another (engine noise). */
  best: 0.01,
  excellent: 0.02,
  good: 0.05,
  inaccuracy: 0.10,
  mistake: 0.20,
  /** Great: the second-best move would have cost at least this much. */
  greatGap: 0.15,
  /** A book move is graded book only if it does not lose more than this. */
  book: 0.05,
} as const;

export interface ClassifyInput {
  mover: 'w' | 'b';
  /** White-POV centipawns before the move (best play) and after the played move. */
  before: number;
  after: number;
  played: string;
  best: string;
  /** White-POV evaluation of the second-best move in the position before (MultiPV 2), if known. */
  secondBest?: number | null;
  /** Number of legal moves the mover had. */
  legalMoves?: number;
  /** The move continues a known opening line. */
  book?: boolean;
  /** The move gives up material that the opponent can take. */
  sacrifice?: boolean;
}

export interface Classification { grade: Grade; /** Expected score lost by the mover, 0..1. */ loss: number }

export function classifyMove(o: ClassifyInput): Classification {
  const s = o.mover === 'w' ? 1 : -1;
  const esBefore = expectedScore(s * o.before);
  const esAfter = expectedScore(s * o.after);
  const loss = Math.max(0, esBefore - esAfter);

  if (o.legalMoves === 1) return { grade: 'forced', loss: 0 };
  if (o.book && loss <= THRESHOLDS.book) return { grade: 'book', loss };

  const floor = mateFloor(s * o.before, s * o.after);
  // A move other than the engine's choice is never called "best", even when it costs nothing:
  // the review then shows another move as the best one. Within engine noise it is "excellent".
  if (o.played === o.best || loss < THRESHOLDS.best) {
    if (o.played !== o.best) return worst({ grade: 'excellent', loss }, floor);
    // Brilliant: a real sacrifice that is also the best move, in a position not already won,
    // and that leaves the mover at least not worse.
    if (o.sacrifice && o.played === o.best && esBefore < 0.95 && esAfter >= 0.45) return { grade: 'brilliant', loss };
    // Great: the only move that keeps the evaluation; the runner-up gives a lot away.
    if (o.secondBest != null && o.played === o.best && esBefore < 0.95) {
      const esSecond = expectedScore(s * o.secondBest);
      if (esAfter - esSecond >= THRESHOLDS.greatGap) return { grade: 'great', loss };
    }
    return { grade: 'best', loss };
  }
  const g: Grade = loss < THRESHOLDS.excellent ? 'excellent' : loss < THRESHOLDS.good ? 'good'
    : loss < THRESHOLDS.inaccuracy ? 'inaccuracy' : loss < THRESHOLDS.mistake ? 'mistake' : 'blunder';
  return worst({ grade: g, loss }, floor);
}

const SEVERITY: Partial<Record<Grade, number>> = { inaccuracy: 1, mistake: 2, blunder: 3 };
const worst = (c: Classification, floor: Grade | null): Classification =>
  floor && (SEVERITY[floor] ?? 0) > (SEVERITY[c.grade] ?? 0) ? { ...c, grade: floor } : c;

/**
 * Walking into a forced mate, or letting one's own forced mate go, is always an error, even when
 * the expected score barely moves because the game was already decided (the rule Lichess uses):
 * a blunder from a playable position, a mistake when already clearly lost (won), an inaccuracy
 * when hopeless anyway. Mover-POV centipawns.
 */
export function mateFloor(before: number, after: number): Grade | null {
  if (after <= -(1900) && isMateScore(after) && !(before <= -1900 && isMateScore(before))) {
    return before < -999 ? 'inaccuracy' : before < -700 ? 'mistake' : 'blunder';
  }
  if (before >= 1900 && isMateScore(before) && !(after >= 1900 && isMateScore(after))) {
    return after > 999 ? 'inaccuracy' : after > 700 ? 'mistake' : 'blunder';
  }
  return null;
}

/** Collapse the ten grades onto the six the first version stored (old records, compact badges). */
export function legacyQuality(g: Grade): 'brilliant' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' {
  if (g === 'brilliant') return 'brilliant';
  if (g === 'great' || g === 'best' || g === 'forced') return 'best';
  if (g === 'excellent' || g === 'good' || g === 'book') return 'good';
  return g;
}
