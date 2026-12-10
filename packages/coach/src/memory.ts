/**
 * Mistake memory (doc 5.2): every important error becomes a card the player must solve again,
 * scheduled with spaced repetition (Leitner boxes). A card answered right moves up a box and
 * comes back later; a wrong answer sends it back to box 1. Cards that reach the last box are
 * "mastered": that mistake is considered gone.
 */
import type { GameReport, MistakeKind } from '@arab-chess/analysis';
import type { Side } from './profile.ts';

export interface MistakeCard {
  /** gameId:ply */
  id: string;
  gameId: string;
  ply: number;
  /** Position just before the opponent's previous move, so the drill shows that move first (puzzle convention). */
  fen: string;
  /** [opponent's previous move, the correct move]. If the error was the first move, only the correct move. */
  moves: string[];
  kind?: MistakeKind;
  why?: string;
  fix?: string;
  box: number;
  due: number;
  seen: number;
  correct: number;
}

/** Days until the next review, per box (box 1 = tomorrow ... box 5 = a month). */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30];
export const MASTERED_BOX = BOX_DAYS.length - 1;
const DAY = 86_400_000;

/** Make cards from a player's mistakes and blunders in one report (existing ids are skipped). */
export function cardsFromReport(r: GameReport, side: Side, now: number, existing: Set<string> = new Set()): MistakeCard[] {
  const out: MistakeCard[] = [];
  r.moves.forEach((m, i) => {
    if (m.mover !== side || (m.grade !== 'mistake' && m.grade !== 'blunder') || !m.bestUci || m.bestUci === m.uci) return;
    const id = `${r.gameId}:${m.ply}`;
    if (existing.has(id)) return;
    const prev = r.moves[i - 1];
    out.push({
      id, gameId: r.gameId, ply: m.ply,
      fen: prev ? prev.fenBefore : m.fenBefore,
      moves: prev ? [prev.uci, m.bestUci] : [m.bestUci],
      kind: m.kind, why: m.why, fix: m.fix,
      box: 1, due: now, seen: 0, correct: 0,
    });
  });
  return out;
}

export function dueCards(cards: MistakeCard[], now: number, limit = 10): MistakeCard[] {
  return cards.filter((c) => c.box < MASTERED_BOX && c.due <= now).sort((a, b) => a.box - b.box || a.due - b.due).slice(0, limit);
}

/** Record an answer; returns the updated card. */
export function answer(c: MistakeCard, correct: boolean, now: number): MistakeCard {
  const box = correct ? Math.min(MASTERED_BOX, c.box + 1) : 1;
  return { ...c, box, seen: c.seen + 1, correct: c.correct + (correct ? 1 : 0), due: now + BOX_DAYS[box]! * DAY };
}

export interface MemoryStats { total: number; due: number; mastered: number; learning: number }
export function memoryStats(cards: MistakeCard[], now: number): MemoryStats {
  const mastered = cards.filter((c) => c.box >= MASTERED_BOX).length;
  return { total: cards.length, due: dueCards(cards, now, Infinity).length, mastered, learning: cards.length - mastered };
}
