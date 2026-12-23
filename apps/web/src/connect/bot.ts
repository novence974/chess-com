/** Pure helpers for the in-browser Lichess bot (tested without network). */

export interface ChallengeLike {
  id: string; rated?: boolean;
  variant?: { key?: string }; speed?: string;
  timeControl?: { type?: string; limit?: number };
  challenger?: { rating?: number };
}

/**
 * Accept every challenge the engine can legally play: standard chess at
 * every Lichess speed (bullet/blitz/rapid/classical/correspondence),
 * rated and casual alike. Variants are declined because the Arab Engine
 * plays standard rules only; ultra-bullet is forbidden for bots by Lichess.
 */
export function shouldAccept(c: ChallengeLike): boolean {
  const rating = c.challenger?.rating;
  if (typeof rating !== 'number' || rating < 2600 || rating > 3800) return false;
  if (c.variant?.key && c.variant.key !== 'standard') return false;
  if (c.speed === 'ultraBullet') return false;
  const limit = c.timeControl?.limit;
  if (c.timeControl?.type === 'clock' && typeof limit === 'number' && limit < 30) return false;
  return true;
}

/** Auto-accept an incoming challenge only inside the rating policy and
 * only while no live game is running. */
export function canAccept(c: ChallengeLike, inLiveGame: boolean): boolean {
  return !inLiveGame && shouldAccept(c);
}

export interface MatchFormat {
  label: string; speed: Speed | 'correspondence';
  limit?: number; inc?: number; daysPerTurn?: number;
}

/**
 * Auto-matchmaking rounds: the owner's chosen clock first, then every
 * other speed Lichess allows bots, correspondence last. Standard variant
 * only, because that is what the engine plays.
 */
export function matchFormats(ownerLimit: number, ownerInc: number): MatchFormat[] {
  const all: MatchFormat[] = [
    { label: `${ownerLimit / 60}+${ownerInc}`, speed: speedFor(ownerLimit, ownerInc), limit: ownerLimit, inc: ownerInc },
    { label: '1+0', speed: 'bullet', limit: 60, inc: 0 },
    { label: '3+2', speed: 'blitz', limit: 180, inc: 2 },
    { label: '10+5', speed: 'rapid', limit: 600, inc: 5 },
    { label: '30+10', speed: 'classical', limit: 1800, inc: 10 },
    { label: 'مراسلة يوم/نقلة', speed: 'correspondence', daysPerTurn: 1 },
  ];
  const seen = new Set<string>();
  return all.filter((f) => {
    const k = `${f.limit ?? ''}+${f.inc ?? ''}/${f.daysPerTurn ?? ''}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/** Side to move from the initial FEN turn plus the plies played so far. */
export function sideToMove(initialFen: string, moves: string): 'white' | 'black' {
  const turn = initialFen.split(/\s+/)[1] === 'b' ? 'black' : 'white';
  const plies = moves.trim() ? moves.trim().split(/\s+/).length : 0;
  return plies % 2 === 0 ? turn : turn === 'white' ? 'black' : 'white';
}

/** Engine think time from the remaining clock: a safe slice, capped. */
export function movetimeMs(remainingMs: number, incMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 200;
  const slice = remainingMs / 30 + incMs * 0.8;
  return Math.max(1, Math.round(Math.min(200, slice, remainingMs * 0.4)));
}

/* ---------- auto-matchmaking against online bots ---------- */

export type Speed = 'bullet' | 'blitz' | 'rapid' | 'classical';

/** Lichess speed category for a clock (estimated duration = limit + 40*inc). */
export function speedFor(limitSec: number, incSec: number): Speed {
  const est = limitSec + 40 * incSec;
  if (est < 180) return 'bullet';
  if (est < 480) return 'blitz';
  if (est < 1500) return 'rapid';
  return 'classical';
}

export interface OnlineBot { username: string; rating: number; games: number }

/** Parse the NDJSON body of GET /api/bot/online into bots with a rating. */
export function parseOnlineBots(ndjson: string, speed: Speed): OnlineBot[] {
  const bots: OnlineBot[] = [];
  for (const line of ndjson.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const u = JSON.parse(t) as {
        username?: string; id?: string;
        perfs?: Record<string, { rating?: number; games?: number } | undefined>;
      };
      const username = u.username ?? u.id ?? '';
      const perf = u.perfs?.[speed];
      if (username && perf && typeof perf.rating === 'number') {
        bots.push({ username, rating: perf.rating, games: perf.games ?? 0 });
      }
    } catch { /* skip malformed line */ }
  }
  return bots;
}

export const OPPONENT_RATING_MIN = 2600;
export const OPPONENT_RATING_MAX = 3800;

/**
 * Order online bots for challenging: only opponents rated 2600-3800 in
 * the relevant speed, strongest (nearest 3800) first, excluding ourselves
 * and anyone already tried recently.
 */
export function rankBots(
  bots: OnlineBot[], me: string, _myRating: number, exclude: ReadonlySet<string>,
): OnlineBot[] {
  const mine = me.toLowerCase();
  return bots
    .filter((b) => b.username.toLowerCase() !== mine
      && !exclude.has(b.username.toLowerCase())
      && b.rating >= OPPONENT_RATING_MIN && b.rating <= OPPONENT_RATING_MAX)
    .sort((a, b) => b.rating - a.rating);
}

const DECLINE_AR: Record<string, string> = {
  generic: 'رفض عام دون سبب محدد',
  later: 'يريد اللعب لاحقاً',
  toofast: 'الوقت سريع جداً عليه',
  tooslow: 'الوقت بطيء جداً عليه',
  timecontrol: 'لا يناسبه ضبط الوقت',
  rated: 'لا يريد مباراة مصنّفة',
  casual: 'لا يريد مباراة غير مصنّفة',
  standard: 'لا يريد الشطرنج القياسي',
  variant: 'لا يريد هذا النوع',
  nobot: 'لا يلعب ضد البوتات',
  onlybot: 'يلعب ضد البوتات فقط',
};

/** Arabic explanation of a Lichess challengeDeclined event, with the reason. */
export function declineText(event: Record<string, unknown>): string {
  const c = (event.challenge ?? {}) as {
    destUser?: { name?: string; id?: string };
    declineReason?: string; declineReasonKey?: string;
  };
  const who = c.destUser?.name ?? c.destUser?.id ?? 'الخصم';
  const key = String(c.declineReasonKey ?? event.declineReasonKey ?? '').toLowerCase();
  const reason = DECLINE_AR[key] ?? c.declineReason ?? String(event.declineReason ?? '');
  return `رفض ${who} التحدي${reason ? `: ${reason}` : ''}`;
}

/** Arabic explanation of a Lichess challengeCanceled event. */
export function cancelText(event: Record<string, unknown>): string {
  const c = (event.challenge ?? {}) as { destUser?: { name?: string; id?: string } };
  const who = c.destUser?.name ?? c.destUser?.id ?? '';
  return `أُلغي التحدي${who ? ` إلى ${who}` : ''} (انتهت مهلته أو سُحب)`;
}
