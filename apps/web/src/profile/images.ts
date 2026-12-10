/** The two pictures for each mistake: the mistake itself and its correction. */
import type { Color } from '@arab-chess/chess-core';
import type { MoveReview } from './archive';
import { COLORS, renderDiagram, type Arrow } from './diagram';
import { fmtEval, ltr, QUALITY_AR } from './review';

const BADGE: Record<string, { text: string; color: string }> = {
  blunder: { text: '??', color: COLORS.bad }, mistake: { text: '?', color: '#e07a2e' }, inaccuracy: { text: '?!', color: '#d2a92a' },
};

export function moveLabel(m: MoveReview, san = m.san): string {
  const n = Number(m.fenBefore.split(' ')[5] ?? '1') || 1;
  return ltr(`${n}${m.mover === 'w' ? '.' : '...'} ${san}`);
}

export function mistakeImage(m: MoveReview, orientation: Color): Promise<HTMLCanvasElement> {
  const arrows: Arrow[] = [];
  if (m.replyUci) arrows.push({ from: m.replyUci.slice(0, 2), to: m.replyUci.slice(2, 4), color: COLORS.reply, dashed: true });
  arrows.push({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: COLORS.bad });
  return renderDiagram({
    fen: m.fenBefore, orientation, arrows,
    marks: [{ sq: m.uci.slice(0, 2), color: COLORS.bad }, { sq: m.uci.slice(2, 4), color: COLORS.bad }],
    title: `الخطأ: ${moveLabel(m)}`,
    badge: BADGE[m.quality],
    caption: `${QUALITY_AR[m.quality]}. ${m.why ?? ''}${m.replySan ? ` (السهم البرتقالي: رد الخصم ${ltr(m.replySan)})` : ''}`,
    footer: `التقييم قبل النقلة ${fmtEval(m.evalBefore)} ← بعدها ${fmtEval(m.evalAfter)}`,
  });
}

export function correctionImage(m: MoveReview, orientation: Color): Promise<HTMLCanvasElement> {
  const arrows: Arrow[] = [];
  arrows.push({ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), color: COLORS.good });
  return renderDiagram({
    fen: m.fenBefore, orientation, arrows,
    marks: [{ sq: m.bestUci.slice(0, 2), color: COLORS.good }, { sq: m.bestUci.slice(2, 4), color: COLORS.good }],
    title: `التصحيح: ${moveLabel(m, m.bestSan)}`,
    badge: { text: '✓', color: COLORS.good },
    caption: m.fix ?? `النقلة الأفضل ${ltr(m.bestSan)}.`,
    footer: `التقييم مع النقلة الصحيحة ${fmtEval(m.evalBefore)} · الخط: ${ltr(m.bestLine.slice(0, 6).join(' '))}`,
  });
}
