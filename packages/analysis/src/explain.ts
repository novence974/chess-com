/**
 * Arabic explanation engine (doc 2.7): why a move was bad, what the opponent threatens, and
 * what the better move does. Rule-based and tied to the position and the engine lines; it
 * never invents a reason the board does not show.
 */
import { ChessGame, type Color, type Square } from '@arab-chess/chess-core';
import { attackersOf, boardFromFen, materialOf, opposite, sqIndex } from './board.ts';
import { describeMotif, hangingPieces, motifsOfMove, PIECE_AR, type Motif } from './tactics.ts';
import { isMateScore } from './score.ts';

export type Phase = 'opening' | 'middlegame' | 'endgame';
export const PHASE_AR: Record<Phase, string> = { opening: 'الافتتاح', middlegame: 'وسط اللعب', endgame: 'النهاية' };

export type MistakeKind =
  | 'missed-mate' | 'allowed-mate' | 'hung-piece' | 'missed-capture' | 'bad-trade' | 'king-safety'
  | 'missed-tactic' | 'allowed-tactic' | 'positional'
  /** The opponent already threatened a piece and the move did nothing about it. */
  | 'ignored-threat'
  /** The opponent's previous move was an error, and the move gave the chance back. */
  | 'missed-opportunity';

export const KIND_AR: Record<MistakeKind, string> = {
  'missed-mate': 'فوّت كش مات', 'allowed-mate': 'سمح بكش مات', 'hung-piece': 'ترك قطعة بلا حماية',
  'missed-capture': 'فوّت كسب قطعة', 'bad-trade': 'تبادل خاسر', 'king-safety': 'أمان الملك',
  'missed-tactic': 'فوّت ضربة تكتيكية', 'allowed-tactic': 'سمح بضربة تكتيكية', positional: 'خطأ تمركزي',
  'ignored-threat': 'لم ينتبه لتهديد', 'missed-opportunity': 'أضاع فرصة من خطأ خصمه',
};

/** Keep Latin chess notation and numbers left-to-right inside Arabic text (Unicode isolate). */
export const ltr = (x: string) => `⁦${x}⁩`;
const lineText = (sans: string[]) => ltr(sans.join(' '));
/** An evaluation from one side's point of view: + is good for that side. */
export const fmtFor = (cp: number, side: Color) => (isMateScore(cp) ? ((side === 'w') === (cp > 0) ? 'كش مات لك' : 'كش مات عليك') : fmtEval(side === 'w' ? cp : -cp));
export const fmtEval = (cp: number) => (isMateScore(cp) ? (cp > 0 ? 'كش مات للأبيض' : 'كش مات للأسود') : ltr(`${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`));

const NON_PAWN: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };

export function phaseOf(fen: string, ply: number): Phase {
  let npm = 0;
  for (const p of boardFromFen(fen)) if (p) npm += NON_PAWN[p.type] ?? 0;
  if (npm <= 26) return 'endgame';
  if (ply < 20 && npm >= 50) return 'opening';
  return 'middlegame';
}

/** Play UCI moves from a FEN; returns SANs and the final FEN (stops at the first illegal move). */
export function playLine(fen: string, uci: string[], max = 8): { sans: string[]; fen: string } {
  const g = new ChessGame(fen);
  const sans: string[] = [];
  for (const m of uci.slice(0, max)) {
    const san = g.sanOf(m);
    if (!san || !g.moveUci(m)) break;
    sans.push(san);
  }
  return { sans, fen: g.fen };
}

/** Material for `side` after a line, continuing while the last move was a capture (exchanges complete). */
function settledMaterial(fen: string, pv: string[], minPlies: number, side: Color): number {
  const g = new ChessGame(fen);
  for (let i = 0; i < pv.length && i < 12; i++) {
    const san = g.sanOf(pv[i]!);
    if (!san || !g.moveUci(pv[i]!)) break;
    if (i + 1 >= minPlies && !san.includes('x')) break;
  }
  return materialOf(boardFromFen(g.fen), side);
}

export interface ExplainInput {
  mover: Color;
  san: string; uci: string;
  fenBefore: string; fenAfter: string;
  evalBefore: number; evalAfter: number;
  phase: Phase;
  bestUci: string; bestSan: string; bestLine: string[];
  /** Engine main lines (UCI) before and after the move. */
  pvBefore: string[]; pvAfter: string[];
  mateBefore?: number; mateAfter?: number;
  replyUci?: string; replySan?: string;
  /** The opponent's move just before this one (SAN), to name what created a threat. */
  prevSan?: string;
}

export interface Explanation { kind: MistakeKind; why: string; fix: string; /** Tactics in the opponent's punishment, or in the move that was missed. */ motifs: Motif[] }

/** «في نقلة واحدة»، «في نقلتين»، «في 3 نقلات», «في 11 نقلة». */
const inMoves = (n: number) => n === 1 ? 'في نقلة واحدة' : n === 2 ? 'في نقلتين' : `في ${ltr(String(n))} ${n <= 10 ? 'نقلات' : 'نقلة'}`;

/**
 * The opponent's winning capture was already there before the move: the same enemy piece already
 * attacked the same piece of ours, standing on the same square, and it was not safe there.
 * The move neither moved it away, defended it enough, nor blocked the attack.
 */
export function threatStood(fenBefore: string, played: string, reply: string, me: Color): boolean {
  const to = reply.slice(2, 4), from = reply.slice(0, 2);
  if (played.slice(0, 2) === to) return false; // the threatened piece moved
  const before = boardFromFen(fenBefore);
  const target = before[sqIndex(to)];
  if (!target || target.color !== me) return false;
  if (!attackersOf(before, sqIndex(to), opposite(me)).includes(sqIndex(from))) return false;
  return hangingPieces(fenBefore, me).some((h) => h.square === to);
}

const motifText = (ms: Motif[], fen: string, uci: string) => ms.filter((m) => m.kind !== 'check').map((m) => describeMotif(m, fen, uci)).join('، ');

export function explainMistake(m: ExplainInput): Explanation {
  const s = m.mover === 'w' ? 1 : -1;
  const me = m.mover, opp = opposite(me);
  const line = lineText(m.bestLine.slice(0, 6));
  const san = ltr(m.san), best = ltr(m.bestSan), reply = m.replySan ? ltr(m.replySan) : '...';
  // Sentences speak to the mover, so their numbers are from the mover's side (+ is good for you).
  const evalNow = fmtFor(m.evalBefore, me), evalAfter = fmtFor(m.evalAfter, me);
  const punish = m.replyUci ? motifsOfMove(m.fenAfter, m.replyUci) : [];
  const missed = m.bestUci ? motifsOfMove(m.fenBefore, m.bestUci) : [];

  if (s * m.evalBefore >= 1900 && s * m.evalAfter < 1900) {
    const n = m.mateBefore != null ? Math.abs(m.mateBefore) : null;
    return { kind: 'missed-mate', motifs: missed, why: `كان عندك كش مات${n ? ` ${inMoves(n)}` : ''}، ونقلة ${san} ضيّعته.`, fix: `العب ${best}، والكش مات يكمل هكذا: ${line}.` };
  }
  if (s * m.evalAfter <= -1900 && s * m.evalBefore > -1900) {
    const n = m.mateAfter != null ? Math.abs(m.mateAfter) : null;
    return { kind: 'allowed-mate', motifs: punish, why: `بعد ${san} يقدر خصمك يكش مات${n ? ` ${inMoves(n)}` : ''} بدءاً بـ ${reply}.`, fix: `النقلة الصحيحة ${best} تسد الطريق على الهجوم وتحافظ على ملكك. الخط: ${line}.` };
  }

  const matBefore = materialOf(boardFromFen(m.fenBefore), me);
  const matPlayed = settledMaterial(m.fenAfter, m.pvAfter, 2, me);
  const matBest = settledMaterial(m.fenBefore, m.pvBefore, 3, me);
  const punishTactic = punish.filter((x) => x.kind !== 'check');

  if (m.replyUci && matPlayed <= matBefore - 2 && matBest > matPlayed + 1) {
    if (punishTactic.length && m.replyUci) {
      return { kind: 'allowed-tactic', motifs: punish, why: `بعد ${san} يرد خصمك بـ ${reply}: ${motifText(punishTactic, m.fenAfter, m.replyUci)}، وتخسر مادة.`, fix: `${best} تمنع هذه الضربة. الخط: ${line}.` };
    }
    const victim = new ChessGame(m.fenAfter).pieceAt(m.replyUci.slice(2, 4) as Square);
    const victimName = victim && victim.color === me ? PIECE_AR[victim.type]! : 'قطعة';
    const fem = !(victim && victim.color === me) || victim.type === 'r';
    if (victim && victim.color === me && threatStood(m.fenBefore, m.uci, m.replyUci, me)) {
      const sq = ltr(m.replyUci.slice(2, 4));
      const since = m.prevSan ? `بعد ${ltr(m.prevSan)} صار خصمك يهدد` : 'كان خصمك يهدد';
      return { kind: 'ignored-threat', motifs: punish, why: `${since} ${victimName} على ${sq}، ونقلة ${san} لم تعالج التهديد، ${fem ? 'فأخذها' : 'فأخذه'} بـ ${reply}.`, fix: `${best} تعالج التهديد وتبقي تقييمك ${evalNow}. الخط: ${line}.` };
    }
    if (m.san.includes('x')) {
      const captured = new ChessGame(m.fenBefore).pieceAt(m.uci.slice(2, 4) as Square);
      return { kind: 'bad-trade', motifs: punish, why: `أخذت ${captured ? PIECE_AR[captured.type] : 'قطعة'} بـ ${san}، لكن خصمك يرد بـ ${reply} وتخسر في التبادل (${ltr(String(matPlayed - matBefore))} نقاط مادة).`, fix: `الأفضل ${best}. الخط: ${line}.` };
    }
    return { kind: 'hung-piece', motifs: punish, why: `بعد ${san} ${fem ? 'بقيت' : 'بقي'} ${victimName} بلا حماية كافية، وخصمك ${fem ? 'يأخذها' : 'يأخذه'} بـ ${reply}.`, fix: `${best} تحافظ على قطعك وتبقي تقييمك ${evalNow}. الخط: ${line}.` };
  }

  const missedTactic = missed.filter((x) => x.kind !== 'check');
  if (matBest >= matBefore + 2 && matPlayed < matBest - 1) {
    if (missedTactic.length) {
      return { kind: 'missed-tactic', motifs: missed, why: `فاتتك ضربة: ${best} كانت ${motifText(missedTactic, m.fenBefore, m.bestUci)}.`, fix: `العب ${best} وتكسب مادة. الخط: ${line}.` };
    }
    const victim = new ChessGame(m.fenBefore).pieceAt(m.bestUci.slice(2, 4) as Square);
    const what = victim && victim.color === opp ? PIECE_AR[victim.type] : 'مادة';
    return { kind: 'missed-capture', motifs: missed, why: `فاتتك فرصة تكسب ${what}. نقلة ${san} لم تستغل ضعف الخصم.`, fix: `العب ${best} وتكسب ${what}. الخط: ${line}.` };
  }
  if (/^K/.test(m.san) && m.phase !== 'endgame') {
    return { kind: 'king-safety', motifs: [], why: `تحريك الملك بـ ${san} في ${PHASE_AR[m.phase]} يعرّضه للهجوم ويضيّع حق التبييت.`, fix: `الأفضل ${best}، وأبقِ الملك في مكان آمن. الخط: ${line}.` };
  }
  return { kind: 'positional', motifs: [], why: `نقلة ${san} أضعفت وضعك: تقييم موقفك نزل من ${evalNow} إلى ${evalAfter}.`, fix: `النقلة الأقوى ${best}، وهي تحافظ على تقييمك ${evalNow}. الخطة: ${line}.` };
}
