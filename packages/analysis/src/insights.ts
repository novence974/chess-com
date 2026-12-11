/**
 * Thinking-process insights (doc 7.5) and the readable game summary (doc 2.8).
 * Only observable facts: time spent per move and the grade of the move. No psychological
 * claims; the text says what happened, not why the player felt it.
 */
import type { Color } from '@arab-chess/chess-core';
import { isError } from './classify.ts';
import { KIND_AR, PHASE_AR, ltr, type MistakeKind, type Phase } from './explain.ts';
import type { GameReport, MoveAnalysis } from './report.ts';

export interface TimeBucket { label: 'fast' | 'normal' | 'long'; moves: number; errors: number; errorRate: number | null }

export interface TimeInsights {
  /** Median thinking time of the side's moves, ms. */
  medianMs: number | null;
  buckets: TimeBucket[];
  /** Errors played in under `FAST_MS` in a position with a real choice. */
  hastyErrors: MoveAnalysis[];
  /** Errors after the side's longest thinks (top fifth). */
  longThinkErrors: MoveAnalysis[];
}

export const FAST_MS = 3000;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function timeInsights(r: GameReport, side: Color): TimeInsights {
  const mine = r.moves.filter((m) => m.mover === side && m.spentMs != null && m.grade !== 'book' && m.grade !== 'forced');
  const med = median(mine.map((m) => m.spentMs!));
  const longCut = [...mine].map((m) => m.spentMs!).sort((a, b) => b - a)[Math.max(0, Math.floor(mine.length / 5) - 1)] ?? Infinity;
  const bucketOf = (ms: number): TimeBucket['label'] => (ms < FAST_MS ? 'fast' : ms >= longCut && mine.length >= 5 ? 'long' : 'normal');
  const buckets: TimeBucket[] = (['fast', 'normal', 'long'] as const).map((label) => {
    const ms = mine.filter((m) => bucketOf(m.spentMs!) === label);
    const errors = ms.filter((m) => isError(m.grade)).length;
    return { label, moves: ms.length, errors, errorRate: ms.length ? errors / ms.length : null };
  });
  return {
    medianMs: med,
    buckets,
    hastyErrors: mine.filter((m) => m.spentMs! < FAST_MS && (m.grade === 'mistake' || m.grade === 'blunder')),
    longThinkErrors: mine.filter((m) => mine.length >= 5 && m.spentMs! >= longCut && (m.grade === 'mistake' || m.grade === 'blunder')),
  };
}

export interface Summary { text: string; recommendations: string[]; weakestPhase: Phase | null; strongestPhase: Phase | null; topMistake: MistakeKind | null }

const ADVICE: Record<MistakeKind, string> = {
  'missed-mate': 'قبل كل نقلة ابحث أولاً عن الكشّات والأخذ والتهديدات: كان عندك كش مات.',
  'allowed-mate': 'بعد كل نقلة اسأل: ما أقوى كش يملكه خصمي الآن؟',
  'hung-piece': 'تأكد قبل النقلة أن كل قطعة تتركها محمية أو غير مهددة.',
  'missed-capture': 'ابحث عن القطع غير المحمية عند خصمك في كل نقلة.',
  'bad-trade': 'احسب التبادل حتى نهايته وعدّ المادة قبل الأخذ.',
  'king-safety': 'بيّت مبكراً وتجنّب تحريك الملك قبل النهاية.',
  'missed-tactic': 'حل ألغاز الشوكة والتثبيت لتلتقط هذه الضربات في مبارياتك.',
  'allowed-tactic': 'قبل النقلة افحص الشوكات والتثبيتات التي قد يملكها خصمك.',
  positional: 'راجع خطط وسط اللعب: نشاط القطع وهيكل البيادق.',
  'ignored-threat': 'بعد كل نقلة لخصمك اسأل أولاً: ماذا يهدد الآن؟ ثم فكّر في خطتك.',
  'missed-opportunity': 'عندما يخطئ خصمك ابحث عن العقاب قبل أي شيء: الأخذ، والكش، والتهديد.',
};

/** A short Arabic summary of one side's game with concrete recommendations. */
export function summarise(r: GameReport, side: Color): Summary {
  const s = r.sides[side];
  const mine = r.moves.filter((m) => m.mover === side);
  const phases = (Object.entries(s.phases) as [Phase, number | null][]).filter(([, v]) => v != null) as [Phase, number][];
  phases.sort((a, b) => a[1] - b[1]);
  const weakest = phases.length > 1 ? phases[0]![0] : null;
  const strongest = phases.length > 1 ? phases[phases.length - 1]![0] : null;
  // Rank problems by what they cost (expected score lost), not by how often they occurred.
  const kinds = new Map<MistakeKind, number>();
  for (const m of mine) if (m.kind) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + m.loss);
  const top = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const errs = s.counts.mistake + s.counts.blunder;
  const parts = [
    s.accuracy != null ? `دقتك ${ltr(String(s.accuracy))}%` : 'لم تُحسب الدقة',
    errs ? `مع ${ltr(String(errs))} ${errs === 1 ? 'خطأ مؤثر' : 'أخطاء مؤثرة'}` : 'بلا أخطاء مؤثرة',
  ];
  if (s.counts.brilliant + s.counts.great) parts.push(`و${ltr(String(s.counts.brilliant + s.counts.great))} من أفضل القرارات`);
  let text = parts.join(' ') + '.';
  if (strongest && weakest && strongest !== weakest) text += ` أقوى مراحلك ${PHASE_AR[strongest]}، وأضعفها ${PHASE_AR[weakest]}.`;
  const recs: string[] = [];
  if (top) recs.push(`${KIND_AR[top]}: ${ADVICE[top]}`);
  const t = timeInsights(r, side);
  if (t.hastyErrors.length >= 2) recs.push(`${ltr(String(t.hastyErrors.length))} من أخطائك الكبيرة جاءت في أقل من ثلاث ثوانٍ. خذ لحظة قبل النقلة في المواقف الحادة.`);
  if (weakest === 'endgame') recs.push('تدرّب على النهايات الأساسية: الملك النشط والبيدق الحر.');
  return { text, recommendations: recs, weakestPhase: weakest, strongestPhase: strongest, topMistake: top };
}
