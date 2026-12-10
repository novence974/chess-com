/**
 * Post-game review: a thin adapter between the player archive and the analysis system
 * (@arab-chess/analysis, track 2). The engine evaluates, the analysis package grades and
 * explains; this file only stores the results: the full versioned report in the "reports"
 * store, and a compact projection on the game record for the player page.
 */
import type { ChessEngine } from '@arab-chess/engine';
import {
  analyseGame, engineEvaluator, fmtEval, GRADE_AR, isError, KIND_AR, ltr, PHASE_AR, PIECE_AR, phaseOf,
  type Grade, type GameReport, type SideReport,
} from '@arab-chess/analysis';
import { bookDepth } from '../learn/openings';
import { saveReport, type GameRecord, type MoveReview, type SideSummary } from './archive';

export const QUALITY_AR: Record<Grade, string> = GRADE_AR;
export { fmtEval, KIND_AR, ltr, PHASE_AR, PIECE_AR, phaseOf };
export const isMistake = isError;

export interface ReviewOptions { movetimeMs: number; onProgress?: (done: number, total: number) => void; shouldStop?: () => boolean }

const summary = (s: SideReport): SideSummary => ({ accuracy: s.accuracy, counts: s.counts, acpl: s.acpl });

/** The compact view of a report that the player page reads. */
export function projectReport(r: GameReport): NonNullable<GameRecord['review']> {
  const moves: MoveReview[] = r.moves.map((m) => ({
    ply: m.ply, mover: m.mover, san: m.san, uci: m.uci, fenBefore: m.fenBefore, fenAfter: m.fenAfter,
    evalBefore: m.evalBefore, evalAfter: m.evalAfter, loss: m.loss, quality: m.grade, phase: m.phase,
    bestUci: m.bestUci, bestSan: m.bestSan, bestLine: m.bestLine,
    replyUci: m.replyUci, replySan: m.replySan, replyLine: m.replyLine,
    kind: m.kind, why: m.why, fix: m.fix, spentMs: m.spentMs, motifs: m.motifs, errorMotifs: m.errorMotifs,
  }));
  return {
    at: r.meta.at, engine: `${r.meta.engine.name} (${r.meta.engine.version})`, analyzer: r.meta.analyzer,
    moves, sides: { w: summary(r.sides.w), b: summary(r.sides.b) },
  };
}

/** Review a whole game. Saves the versioned report; returns the record with `review` filled and status "done". */
export async function reviewGame(rec: GameRecord, engine: ChessEngine, o: ReviewOptions): Promise<GameRecord> {
  const bookPlies = await bookDepth(rec.startFen, rec.moves).catch(() => 0);
  const report = await analyseGame(
    { gameId: rec.id, startFen: rec.startFen, moves: rec.moves, spentMs: rec.spentMs, bookPlies },
    engineEvaluator(engine, { movetimeMs: o.movetimeMs, depth: 18, multiPv: 2 }),
    { onProgress: o.onProgress, shouldStop: o.shouldStop },
  );
  await saveReport(report);
  rec.sans = report.moves.map((m) => m.san);
  rec.review = projectReport(report);
  rec.status = 'done';
  return rec;
}
