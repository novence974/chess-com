/**
 * Game report (doc 2.8) with analysis versioning (doc 4.4 and 6.2): the report is derived data.
 * It records which analyzer version, which engine and which settings produced it, and it is
 * stored apart from the game itself, so games can be re-analysed and versions compared.
 *
 * The engine is reached through `Evaluator`, so this module runs the same in the browser,
 * in a worker, or on a server job queue.
 */
import { ChessGame, type Color, type Square } from '@arab-chess/chess-core';
import { classifyMove, isError, legacyQuality, type Grade, GRADES } from './classify.ts';
import { explainMistake, fmtFor, ltr, phaseOf, playLine, type MistakeKind, type Phase } from './explain.ts';
import { motifsOfMove, type Motif } from './tactics.ts';
import { accuracy, expectedScore, isMateScore, MATE_CP } from './score.ts';
import { turnOf, VALUE } from './board.ts';

/** Bump when classification, thresholds or explanations change in a way that changes reports. */
export const ANALYZER_VERSION = '2.2.0';

export interface PositionEval {
  /** White-POV centipawns (mates as ±(2000 - 5n)). */
  eval: number;
  best: string;
  pv: string[];
  mate?: number;
  /** White-POV evaluation of the second-best move (MultiPV 2), when the evaluator gives it. */
  second?: number | null;
  depth?: number;
}

export interface Evaluator {
  /** Name and build of the engine, recorded in every report. */
  readonly engine: { name: string; version: string };
  readonly settings: { movetimeMs: number; multiPv: number; depth?: number };
  evaluate(fen: string): Promise<PositionEval>;
}

export interface MoveAnalysis {
  ply: number;
  mover: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: number;
  evalAfter: number;
  /** Expected score lost by the mover, 0..1. */
  loss: number;
  grade: Grade;
  phase: Phase;
  bestUci: string;
  bestSan: string;
  bestLine: string[];
  replyUci?: string;
  replySan?: string;
  replyLine?: string[];
  /** Tactics the played move creates. */
  motifs: Motif[];
  /** For errors: what went wrong and the correction. */
  kind?: MistakeKind;
  why?: string;
  fix?: string;
  /** Tactics in the punishment (or in the missed move). */
  errorMotifs?: Motif[];
  spentMs?: number;
}

export interface SideReport {
  accuracy: number | null;
  counts: Record<Grade, number>;
  /** Average centipawn loss (capped at 1000 per move). */
  acpl: number;
  /** Accuracy per phase (null when the side made no move in that phase). */
  phases: Record<Phase, number | null>;
}

export interface GameReport {
  gameId: string;
  meta: { analyzer: string; engine: { name: string; version: string }; settings: Evaluator['settings']; at: number };
  moves: MoveAnalysis[];
  sides: { w: SideReport; b: SideReport };
}

export interface ReportInput {
  gameId: string;
  startFen: string;
  /** UCI moves. */
  moves: string[];
  spentMs?: number[];
  /** How many plies from the start follow known opening theory (book). */
  bookPlies?: number;
}

export interface ReportOptions { onProgress?: (done: number, total: number) => void; shouldStop?: () => boolean }

const emptyCounts = (): Record<Grade, number> => Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;

function terminalEval(fen: string): PositionEval | null {
  const st = new ChessGame(fen).status();
  if (st.kind === 'checkmate') return { eval: st.winner === 'w' ? MATE_CP : -MATE_CP, best: '', pv: [] };
  if (st.kind === 'draw') return { eval: 0, best: '', pv: [] };
  return null;
}

/** A sacrifice: a minor piece or more moved to a square where the opponent wins it for less. */
function isSacrifice(fenBefore: string, uci: string, replyBest: string): boolean {
  const g = new ChessGame(fenBefore);
  const mv = g.pieceAt(uci.slice(0, 2) as Square);
  const victim = g.pieceAt(uci.slice(2, 4) as Square);
  if (!mv || mv.type === 'k' || VALUE[mv.type] < 3) return false;
  const gained = victim ? VALUE[victim.type] : 0;
  return gained + 1 < VALUE[mv.type] && replyBest.slice(2, 4) === uci.slice(2, 4);
}

function sideReport(moves: MoveAnalysis[], side: Color): SideReport {
  const mine = moves.filter((m) => m.mover === side);
  const counts = emptyCounts();
  let cpl = 0;
  const s = side === 'w' ? 1 : -1;
  for (const m of mine) {
    counts[m.grade]++;
    cpl += Math.min(1000, Math.max(0, s * (m.evalBefore - m.evalAfter)));
  }
  const byPhase = (p: Phase) => accuracy(mine.filter((m) => m.phase === p).map((m) => m.loss));
  return {
    accuracy: accuracy(mine.map((m) => m.loss)),
    counts,
    acpl: mine.length ? Math.round(cpl / mine.length) : 0,
    phases: { opening: byPhase('opening'), middlegame: byPhase('middlegame'), endgame: byPhase('endgame') },
  };
}

/** Expected score an opponent's error must hand over to count as an opportunity (doc: Missed Opportunities). */
export const OPPORTUNITY = 0.10;

/**
 * What the opponent's previous move gave the mover: the rise of the mover's expected score from
 * before that move to now. Only an opponent's error counts (inaccuracy and better are ordinary play).
 */
export function opportunityFrom(prev: MoveAnalysis, nowEval: number, mover: Color): number {
  if (prev.mover === mover || (prev.grade !== 'mistake' && prev.grade !== 'blunder')) return 0;
  const s = mover === 'w' ? 1 : -1;
  return expectedScore(s * nowEval) - expectedScore(s * prev.evalBefore);
}

/** Analyse a whole game: evaluate every position, grade and explain every move. */
export async function analyseGame(input: ReportInput, ev: Evaluator, o: ReportOptions = {}): Promise<GameReport> {
  const g = new ChessGame(input.startFen);
  const fens = [g.fen];
  const sans: string[] = [];
  const legal: number[] = [];
  for (const m of input.moves) {
    legal.push(g.legalMovesUci().length);
    const san = g.sanOf(m);
    if (!san || !g.moveUci(m)) break;
    sans.push(san); fens.push(g.fen);
  }
  const evals: PositionEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (o.shouldStop?.()) throw new Error('stopped');
    evals.push(terminalEval(fens[i]!) ?? await ev.evaluate(fens[i]!));
    o.onProgress?.(i + 1, fens.length);
  }

  const moves: MoveAnalysis[] = [];
  for (let i = 0; i < sans.length; i++) {
    const before = evals[i]!, after = evals[i + 1]!;
    const mover: Color = turnOf(fens[i]!);
    const uci = input.moves[i]!;
    const { grade, loss } = classifyMove({
      mover, before: before.eval, after: after.eval, played: uci, best: before.best,
      secondBest: before.second, legalMoves: legal[i], book: i < (input.bookPlies ?? 0),
      sacrifice: isSacrifice(fens[i]!, uci, after.best),
    });
    const bestLine = playLine(fens[i]!, before.pv, 8).sans;
    const reply = after.best ? playLine(fens[i + 1]!, after.pv, 6).sans : [];
    const m: MoveAnalysis = {
      ply: i + 1, mover, san: sans[i]!, uci, fenBefore: fens[i]!, fenAfter: fens[i + 1]!,
      evalBefore: before.eval, evalAfter: after.eval, loss, grade, phase: phaseOf(fens[i]!, i),
      bestUci: before.best, bestSan: bestLine[0] ?? before.best, bestLine,
      replyUci: after.best || undefined, replySan: reply[0], replyLine: reply,
      motifs: motifsOfMove(fens[i]!, uci), spentMs: input.spentMs?.[i],
    };
    if (isError(grade) && before.best && before.best !== uci) {
      const prev = moves[i - 1];
      const x = explainMistake({ ...m, pvBefore: before.pv, pvAfter: after.pv, mateBefore: before.mate, mateAfter: after.mate, prevSan: prev?.san });
      m.kind = x.kind; m.why = x.why; m.fix = x.fix; m.errorMotifs = x.motifs;
      // It counts when the move gives back at least half of what the opponent's error handed over.
      const offered = prev ? opportunityFrom(prev, before.eval, mover) : 0;
      if (offered >= OPPORTUNITY && loss >= offered / 2 && (x.kind === 'missed-capture' || x.kind === 'missed-tactic' || x.kind === 'positional')) {
        m.kind = 'missed-opportunity';
        m.why = `أخطأ خصمك بـ ${ltr(prev!.san)} وفتح لك فرصة، فصار تقييمك ${fmtFor(before.eval, mover)}. ${x.why}`;
      }
    }
    moves.push(m);
  }
  return {
    gameId: input.gameId,
    meta: { analyzer: ANALYZER_VERSION, engine: ev.engine, settings: ev.settings, at: Date.now() },
    moves,
    sides: { w: sideReport(moves, 'w'), b: sideReport(moves, 'b') },
  };
}

/** The decisive moments: errors that changed the expected result, and the best decisions. */
export function keyMoments(r: GameReport, side: Color): { errors: MoveAnalysis[]; highlights: MoveAnalysis[]; missed: MoveAnalysis[] } {
  const mine = r.moves.filter((m) => m.mover === side);
  return {
    errors: mine.filter((m) => m.grade === 'mistake' || m.grade === 'blunder').sort((a, b) => b.loss - a.loss),
    highlights: mine.filter((m) => m.grade === 'brilliant' || m.grade === 'great'),
    missed: mine.filter((m) => m.kind === 'missed-mate' || m.kind === 'missed-capture' || m.kind === 'missed-tactic'),
  };
}

export { legacyQuality, isMateScore };
