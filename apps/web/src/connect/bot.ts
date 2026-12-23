/** Pure helpers for the in-browser Lichess bot (tested without network). */

export interface ChallengeLike {
  id: string; rated?: boolean;
  variant?: { key?: string }; speed?: string;
  timeControl?: { type?: string; limit?: number };
}

/** Accept standard challenges only: no variants, no ultra-bullet, clock >= 30s. */
export function shouldAccept(c: ChallengeLike, acceptRated: boolean): boolean {
  if (c.variant?.key && c.variant.key !== 'standard') return false;
  if (c.speed === 'ultraBullet') return false;
  if (c.rated && !acceptRated) return false;
  const limit = c.timeControl?.limit;
  if (c.timeControl?.type === 'clock' && typeof limit === 'number' && limit < 30) return false;
  return true;
}

/** Side to move from the initial FEN turn plus the plies played so far. */
export function sideToMove(initialFen: string, moves: string): 'white' | 'black' {
  const turn = initialFen.split(/\s+/)[1] === 'b' ? 'black' : 'white';
  const plies = moves.trim() ? moves.trim().split(/\s+/).length : 0;
  return plies % 2 === 0 ? turn : turn === 'white' ? 'black' : 'white';
}

/** Engine think time from the remaining clock: a safe slice, capped. */
export function movetimeMs(remainingMs: number, incMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 1000;
  const slice = remainingMs / 30 + incMs * 0.8;
  return Math.round(Math.min(2500, Math.max(80, Math.min(slice, remainingMs * 0.4))));
}
