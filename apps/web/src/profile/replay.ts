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

export type OpponentKind = 'bot' | 'human' | 'online';
export function opponentKind(g: Pick<GameRecord, 'mode'>): OpponentKind {
  return g.mode === 'ai' ? 'bot' : g.mode === 'online' ? 'online' : 'human';
}
