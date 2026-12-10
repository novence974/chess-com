/**
 * Expected score (doc 2.3): turning engine evaluations into chances. All functions take
 * centipawns from the point of view of the side the score belongs to; mates are encoded as
 * ±(2000 - 5·n) so they stay ordered and comparable.
 *
 * The constants are starting points, not calibrated to our own games yet. They live here and
 * nowhere else, so calibration (fitting on reviewed games) changes one file.
 */
export const MATE_CP = 2000;
export const isMateScore = (cp: number) => Math.abs(cp) >= MATE_CP - 100;

/** Engine line (side-to-move POV) → White-POV centipawns. */
export function whiteCp(info: { scoreCp?: number; mate?: number } | undefined, turn: 'w' | 'b'): number | null {
  if (!info) return null;
  let v: number;
  if (info.mate != null) v = info.mate > 0 ? MATE_CP - info.mate * 5 : info.mate < 0 ? -MATE_CP - info.mate * 5 : -MATE_CP;
  else if (info.scoreCp != null) v = info.scoreCp;
  else return null;
  return turn === 'w' ? v : -v;
}

/** Expected score 0..1 (win = 1, draw = ½). Logistic model, the same curve Lichess publishes. */
export function expectedScore(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export interface Wdl { win: number; draw: number; loss: number }

/**
 * Win / draw / loss estimate. Two shifted logistics give a draw band that narrows as the
 * advantage grows and as material comes off (`phase` 1 = full board, 0 = bare kings and pawns:
 * endgames are more decisive per pawn of advantage). win + draw/2 tracks `expectedScore`.
 */
export function wdl(cp: number, phase = 1): Wdl {
  if (cp >= MATE_CP - 100) return { win: 1, draw: 0, loss: 0 };
  if (cp <= -(MATE_CP - 100)) return { win: 0, draw: 0, loss: 1 };
  const width = 160 + 60 * Math.max(0, Math.min(1, phase));
  const scale = 135;
  const win = 1 / (1 + Math.exp(-(cp - width / 2) / scale));
  const loss = 1 / (1 + Math.exp((cp + width / 2) / scale));
  return { win, loss, draw: Math.max(0, 1 - win - loss) };
}

/** Accuracy 0..100 for one move from the expected score it gave away (Lichess's published curve). */
export function moveAccuracy(loss: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss * 100) - 3.1669));
}

/** Game accuracy: the mean of move accuracies, one decimal. */
export function accuracy(losses: number[]): number | null {
  if (!losses.length) return null;
  const sum = losses.reduce((a, l) => a + moveAccuracy(l), 0);
  return Math.round((sum / losses.length) * 10) / 10;
}
