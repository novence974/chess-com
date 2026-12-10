/**
 * Post-game review with محرك العرب: evaluate every position, grade every move, and for each
 * inaccuracy, mistake and blunder work out what went wrong and what the correct move was,
 * explained in Arabic.
 */
import { ChessGame, type Color, type Square } from '@arab-chess/chess-core';
import type { ChessEngine } from '@arab-chess/engine';
import { accuracy, classifyMove, whiteCp } from '../learn/analysis';
import type { GameRecord, MistakeKind, MoveReview, Phase, Quality, SideSummary } from './archive';

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_AR: Record<string, string> = { p: 'البيدق', n: 'الحصان', b: 'الفيل', r: 'القلعة', q: 'الوزير', k: 'الملك' };
export const QUALITY_AR: Record<Quality, string> = {
  brilliant: 'نقلة عبقرية', best: 'أفضل نقلة', good: 'نقلة جيدة', inaccuracy: 'عدم دقة', mistake: 'خطأ', blunder: 'خطأ فادح',
};
export const KIND_AR: Record<MistakeKind, string> = {
  'missed-mate': 'فوّت كش مات', 'allowed-mate': 'سمح بكش مات', 'hung-piece': 'ترك قطعة بلا حماية',
  'missed-capture': 'فوّت كسب قطعة', 'bad-trade': 'تبادل خاسر', 'king-safety': 'أمان الملك', positional: 'خطأ تمركزي',
};
export const PHASE_AR: Record<Phase, string> = { opening: 'الافتتاح', middlegame: 'وسط اللعب', endgame: 'النهاية' };

/** Keep Latin chess notation and numbers left-to-right inside Arabic text (Unicode isolate). */
export const ltr = (x: string) => `\u2066${x}\u2069`;
const lineText = (sans: string[]) => ltr(sans.join(' '));

const isMistake = (q: Quality) => q === 'inaccuracy' || q === 'mistake' || q === 'blunder';
const fmtEval = (cp: number) => (Math.abs(cp) >= 1900 ? (cp > 0 ? 'كش مات للأبيض' : 'كش مات للأسود') : ltr(`${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`));

/** Material balance from a side's point of view. */
function material(fen: string, side: Color): number {
  let s = 0;
  for (const [, p] of new ChessGame(fen).pieces()) s += (p.color === side ? 1 : -1) * VALUE[p.type]!;
  return s;
}

function nonPawnMaterial(fen: string): number {
  let s = 0;
  for (const [, p] of new ChessGame(fen).pieces()) if (p.type !== 'p') s += VALUE[p.type]!;
  return s;
}

export function phaseOf(fen: string, ply: number): Phase {
  const npm = nonPawnMaterial(fen);
  if (npm <= 26) return 'endgame';
  if (ply < 20 && npm >= 50) return 'opening';
  return 'middlegame';
}

/** Play UCI moves from a FEN; returns SANs and the final FEN (stops at the first illegal move). */
function playLine(fen: string, uci: string[], max = 8): { sans: string[]; fen: string } {
  const g = new ChessGame(fen);
  const sans: string[] = [];
  for (const m of uci.slice(0, max)) {
    const san = g.sanOf(m);
    if (!san || !g.moveUci(m)) break;
    sans.push(san);
  }
  return { sans, fen: g.fen };
}

/**
 * Material for `side` after following an engine line for at least `minPlies`, continuing while the
 * last move was a capture, so exchanges are counted to the end (a recapture is never cut off).
 */
function settledMaterial(fen: string, pv: string[], minPlies: number, side: Color): number {
  const g = new ChessGame(fen);
  for (let i = 0; i < pv.length && i < 12; i++) {
    const san = g.sanOf(pv[i]!);
    if (!san || !g.moveUci(pv[i]!)) break;
    if (i + 1 >= minPlies && !san.includes('x')) break;
  }
  return material(g.fen, side);
}

interface NodeEval { eval: number; best: string; pv: string[]; mate?: number }

/** Explain one bad move. */
function explain(m: MoveReview, before: NodeEval, after: NodeEval): { kind: MistakeKind; why: string; fix: string } {
  const s = m.mover === 'w' ? 1 : -1;
  const me = m.mover;
  const opp: Color = me === 'w' ? 'b' : 'w';
  const line = lineText(m.bestLine.slice(0, 6));
  const san = ltr(m.san), best = ltr(m.bestSan), reply = m.replySan ? ltr(m.replySan) : '...';
  const evalNow = fmtEval(m.evalBefore), evalAfter = fmtEval(m.evalAfter);

  // 1. Missed a forced mate.
  if (s * m.evalBefore >= 1900 && s * m.evalAfter < 1900) {
    const n = before.mate != null ? Math.abs(before.mate) : null;
    return {
      kind: 'missed-mate',
      why: `كان عندك كش مات${n ? ` في ${n}` : ''}، ونقلة ${san} ضيّعته.`,
      fix: `العب ${best}، والكش مات يكمل هكذا: ${line}.`,
    };
  }
  // 2. Allowed the opponent a forced mate.
  if (s * m.evalAfter <= -1900 && s * m.evalBefore > -1900) {
    const n = after.mate != null ? Math.abs(after.mate) : null;
    return {
      kind: 'allowed-mate',
      why: `بعد ${san} يقدر خصمك يكش مات${n ? ` في ${n}` : ''} بدءاً بـ ${reply}.`,
      fix: `النقلة الصحيحة ${best} تسد الطريق على الهجوم وتحافظ على ملكك. الخط: ${line}.`,
    };
  }
  // Material after the played move and the opponent's best reply line, versus after the best line.
  const matBefore = material(m.fenBefore, me);
  const matPlayed = settledMaterial(m.fenAfter, after.pv, 2, me);
  const matBest = settledMaterial(m.fenBefore, before.pv, 3, me);

  // 3/4. Lost material to the reply.
  if (m.replyUci && matPlayed <= matBefore - 2 && matBest > matPlayed + 1) {
    const g = new ChessGame(m.fenAfter);
    const target = m.replyUci.slice(2, 4) as Square;
    const victim = g.pieceAt(target);
    const victimName = victim && victim.color === me ? PIECE_AR[victim.type]! : 'قطعة';
    if (m.san.includes('x')) {
      const captured = new ChessGame(m.fenBefore).pieceAt(m.uci.slice(2, 4) as Square);
      return {
        kind: 'bad-trade',
        why: `أخذت ${captured ? PIECE_AR[captured.type] : 'قطعة'} بـ ${san}، بس خصمك يرد بـ ${reply} وتطلع خسران في التبادل (${ltr(String(matPlayed - matBefore))} نقاط مادة).`,
        fix: `الأفضل ${best}. الخط: ${line}.`,
      };
    }
    return {
      kind: 'hung-piece',
      why: `بعد ${san} صار ${victimName} بدون حماية كافية، وخصمك ياخذه بـ ${reply}.`,
      fix: `${best} تحافظ على قطعك وتبقي التقييم ${evalNow}. الخط: ${line}.`,
    };
  }
  // 5. Missed winning material.
  if (matBest >= matBefore + 2 && matPlayed < matBest - 1) {
    const g = new ChessGame(m.fenBefore);
    const victim = g.pieceAt(m.bestUci.slice(2, 4) as Square);
    const what = victim && victim.color === opp ? PIECE_AR[victim.type] : 'مادة';
    return {
      kind: 'missed-capture',
      why: `فاتتك فرصة تكسب ${what}. نقلة ${san} ما استغلت ضعف الخصم.`,
      fix: `العب ${best} وتكسب ${what}. الخط: ${line}.`,
    };
  }
  // 6. King walks in the middle game.
  if (/^K/.test(m.san) && m.phase !== 'endgame') {
    return {
      kind: 'king-safety',
      why: `تحريك الملك بـ ${san} في ${m.phase === 'opening' ? 'الافتتاح' : 'وسط اللعب'} يعرّضه للهجوم ويضيّع حق التبييت.`,
      fix: `الأفضل ${best}، وخل الملك في مكان آمن. الخط: ${line}.`,
    };
  }
  return {
    kind: 'positional',
    why: `نقلة ${san} أضعفت وضعك: التقييم نزل من ${evalNow} إلى ${evalAfter}.`,
    fix: `النقلة الأقوى ${best}، وهي تحافظ على التقييم ${evalNow}. الخطة: ${line}.`,
  };
}

function summarise(moves: MoveReview[], side: Color): SideSummary {
  const mine = moves.filter((m) => m.mover === side);
  const counts: Record<Quality, number> = { brilliant: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  let cpl = 0;
  for (const m of mine) {
    counts[m.quality]++;
    const s = side === 'w' ? 1 : -1;
    cpl += Math.min(1000, Math.max(0, s * (m.evalBefore - m.evalAfter)));
  }
  return { accuracy: accuracy(mine.map((m) => m.loss)), counts, acpl: mine.length ? Math.round(cpl / mine.length) : 0 };
}

export interface ReviewOptions { movetimeMs: number; onProgress?: (done: number, total: number) => void; shouldStop?: () => boolean }

/** Review a whole game. Returns the record with `review` filled and status "done". */
export async function reviewGame(rec: GameRecord, engine: ChessEngine, o: ReviewOptions): Promise<GameRecord> {
  const g = new ChessGame(rec.startFen);
  const fens = [g.fen];
  const sans: string[] = [];
  for (const m of rec.moves) {
    const san = g.sanOf(m);
    if (!san || !g.moveUci(m)) break;
    sans.push(san); fens.push(g.fen);
  }
  const evals: NodeEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (o.shouldStop?.()) throw new Error('stopped');
    const pos = new ChessGame(fens[i]!);
    const st = pos.status();
    if (st.kind === 'checkmate') evals.push({ eval: st.winner === 'w' ? 2000 : -2000, best: '', pv: [] });
    else if (st.kind === 'draw') evals.push({ eval: 0, best: '', pv: [] });
    else {
      const res = await engine.search(fens[i]!, { movetimeMs: o.movetimeMs, depth: 18 });
      evals.push({ eval: whiteCp(res.info, pos.turn) ?? 0, best: res.bestMove, pv: res.info?.pv ?? [res.bestMove], mate: res.info?.mate });
    }
    o.onProgress?.(i + 1, fens.length);
  }

  const moves: MoveReview[] = [];
  for (let i = 0; i < sans.length; i++) {
    const before = evals[i]!, after = evals[i + 1]!;
    const mover: Color = new ChessGame(fens[i]!).turn;
    const uci = rec.moves[i]!;
    const victim = new ChessGame(fens[i]!).pieceAt(uci.slice(2, 4) as Square);
    const mv = new ChessGame(fens[i]!).pieceAt(uci.slice(0, 2) as Square);
    const sacrifice = !!mv && VALUE[mv.type]! >= 3 && (!victim || VALUE[victim.type]! < VALUE[mv.type]!) && after.best.slice(2, 4) === uci.slice(2, 4);
    const { q, loss } = classifyMove({ mover, before: before.eval, after: after.eval, played: uci, best: before.best, sacrifice });
    const bestLine = playLine(fens[i]!, before.pv, 8).sans;
    const reply = after.best ? playLine(fens[i + 1]!, after.pv, 6).sans : [];
    const m: MoveReview = {
      ply: i + 1, mover, san: sans[i]!, uci, fenBefore: fens[i]!, fenAfter: fens[i + 1]!,
      evalBefore: before.eval, evalAfter: after.eval, loss, quality: q, phase: phaseOf(fens[i]!, i),
      bestUci: before.best, bestSan: bestLine[0] ?? before.best, bestLine,
      replyUci: after.best || undefined, replySan: reply[0], replyLine: reply,
      spentMs: rec.spentMs?.[i],
    };
    if (isMistake(q) && before.best && before.best !== uci) Object.assign(m, explain(m, before, after));
    moves.push(m);
  }
  rec.sans = sans;
  rec.review = { at: Date.now(), engine: 'محرك العرب', moves, sides: { w: summarise(moves, 'w'), b: summarise(moves, 'b') } };
  rec.status = 'done';
  return rec;
}

export { isMistake, fmtEval };
