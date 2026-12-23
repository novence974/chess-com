/**
 * Full game replay for «مراجعة المباريات»: every position of a saved game, step by step,
 * whether or not the engine review has finished yet.
 */
import { ChessGame, type Color } from '@arab-chess/chess-core';
import type { GameRecord } from './archive.ts';

export interface ReplayStep {
  /** 0 = start position, n = after ply n. */
  ply: number;
  fen: string;
  san: string | null;
  uci: string | null;
  mover: Color | null;
}

/** All positions of the game; stops cleanly if a stored move no longer parses. */
export function replaySteps(g: Pick<GameRecord, 'startFen' | 'moves' | 'sans'>): ReplayStep[] {
  const game = new ChessGame(g.startFen);
  const steps: ReplayStep[] = [{ ply: 0, fen: game.fen, san: null, uci: null, mover: null }];
  g.moves.forEach((uci, i) => {
    const mover = game.turn;
    const r = game.moveUci(uci);
    if (!r) return;
    steps.push({ ply: i + 1, fen: game.fen, san: g.sans[i] ?? r.san, uci, mover });
  });
  return steps;
}

/** Video-style replay clock: one ply = 1000ms at 1×, starting at exactly 0.000. */
export const PLY_MS = 1000;
export const replayDurationMs = (stepCount: number) => Math.max(0, stepCount - 1) * PLY_MS;
export const plyAtMs = (ms: number, stepCount: number) =>
  Math.max(0, Math.min(Math.max(0, stepCount - 1), Math.floor(ms / PLY_MS)));
/** Seek by whole seconds (5s / 60s buttons), clamped to [0, duration]. */
export const seekMs = (ms: number, deltaSec: number, stepCount: number) =>
  Math.max(0, Math.min(replayDurationMs(stepCount), ms + deltaSec * 1000));

/** Board-square centre in an 800×800 overlay, honouring board orientation. */
export function squareCentre(sq: string, side: Color): { x: number; y: number } {
  const file = sq.charCodeAt(0) - 97; // a=0 … h=7
  const rank = Number(sq[1]); // 1…8
  const col = side === 'w' ? file : 7 - file;
  const row = side === 'w' ? 8 - rank : rank - 1;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

export type OpponentKind = 'bot' | 'human' | 'online';
export function opponentKind(g: Pick<GameRecord, 'mode'>): OpponentKind {
  return g.mode === 'ai' ? 'bot' : g.mode === 'online' ? 'online' : 'human';
}
