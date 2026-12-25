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
  // Owner order: accept every game the engine can legally play.
  if (c.variant?.key && c.variant.key !== 'standard') return false;
  if (c.speed === 'ultraBullet') return false;
  const limit = c.timeControl?.limit;
  if (c.timeControl?.type === 'clock' && typeof limit === 'number' && limit < 30) return false;
  return true;
}

/** Auto-accept an incoming challenge only inside the rating policy and
 * only while no live game is running. */
export function canAccept(c: ChallengeLike, inLiveGame: boolean): boolean {
  // Owner order: once a game has started, accept no second request.
  if (inLiveGame) return false;
  return shouldAccept(c);
}

/** Owner clock: one minute, no increment, fixed. */
export const OWNER_LIMIT_SEC = 60;
export const OWNER_INC_SEC = 0;
/** Wait this long for a challenged bot to accept, then search again. */
export const ACCEPT_WAIT_MS = 20_000;
/** Search (scan online bots / pending challenges) every 10 seconds.
 * This is only scanning; outgoing challenges still respect
 * CHALLENGE_GAP_MS so Lichess 429 limits are never crossed. */
export const SEARCH_EVERY_MS = 10_000;
/** Tab/24-7 exchange lock: the tab renews this lease while it runs; the
 * 24/7 Worker yields the single Lichess event stream while it is fresh
 * and resumes by itself when it expires or is released. */
export const TAB_LEASE_TTL_MS = 45_000;
export const TAB_LEASE_HEARTBEAT_MS = 15_000;
export const tabLeaseFresh = (until: number, now: number): boolean => until > now;

/** English self-introduction sent in the game chat. */
export const BOT_GREETING = 'Hello! I am Northna. Good luck, have fun!';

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
  // Owner-approved 2026-12-25: blitz 3+2 rated first (established rating,
  // widest bot acceptance), then bullet 1+0, then the rest. The owner's
  // own clock stays first only when it is not one of those.
  const all: MatchFormat[] = [
    { label: '3+2', speed: 'blitz', limit: 180, inc: 2 },
    { label: '1+0', speed: 'bullet', limit: 60, inc: 0 },
    { label: `${ownerLimit / 60}+${ownerInc}`, speed: speedFor(ownerLimit, ownerInc), limit: ownerLimit, inc: ownerInc },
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
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 50;
  // 1+0 flag losses: think in a small slice and never spend a large
  // share of a short clock; network latency needs the reserve.
  const cap = remainingMs < 5_000 ? 50 : remainingMs < 15_000 ? 100 : 200;
  const slice = remainingMs / 40 + incMs * 0.8;
  return Math.max(1, Math.round(Math.min(cap, slice, remainingMs * 0.2)));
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

export interface OnlineBot { username: string; rating: number; games: number; prov?: boolean }

/** Parse the NDJSON body of GET /api/bot/online into bots with a rating. */
export function parseOnlineBots(ndjson: string, speed: Speed): OnlineBot[] {
  const bots: OnlineBot[] = [];
  for (const line of ndjson.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const u = JSON.parse(t) as {
        username?: string; id?: string;
        perfs?: Record<string, { rating?: number; games?: number; prov?: boolean } | undefined>;
      };
      const username = u.username ?? u.id ?? '';
      const perf = u.perfs?.[speed];
      if (username && perf && typeof perf.rating === 'number') {
        bots.push({ username, rating: perf.rating, games: perf.games ?? 0, prov: perf.prov === true });
      }
    } catch { /* skip malformed line */ }
  }
  return bots;
}

/**
 * Order online bots for challenging: a RANDOM opponent rated at our
 * level or higher in the same speed, never below us (owner order
 * 2026-12-25), reshuffled every search so we never burn the
 * one-challenge-per-65s slot on the same strongest bot that keeps
 * declining. Only bots that have actually played are eligible:
 * provisional ratings are fake (odds-only bots, e.g. LeelaKnightOdds
 * bullet 3630 with 0 games, decline every standard challenge).
 * Established bots within +450 first (shuffled), then stronger
 * established bots (shuffled), provisional at/above us last. Known
 * acceptors keep priority only when they are also at/above us.
 * Incoming challenges are unaffected: auto-accept stays as ordered.
 */
export const DECLINE_EXCLUDE_MS = 24 * 60 * 60_000; // decliners rest a full day
export const TIMEOUT_EXCLUDE_MS = 6 * 60 * 60_000;
export function rankBots(
  bots: OnlineBot[], me: string, myRating: number, exclude: ReadonlySet<string>,
  knownAcceptors: ReadonlySet<string> = new Set(),
  rng: () => number = Math.random,
): OnlineBot[] {
  const mine = me.toLowerCase();
  const pool = bots.filter((b) => b.username.toLowerCase() !== mine
    && !exclude.has(b.username.toLowerCase()) && b.games > 0
    && b.rating >= myRating); // at our level or higher, never below
  const shuffle = (xs: OnlineBot[]) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const established = pool.filter((b) => !b.prov);
  const known = established.filter((b) => knownAcceptors.has(b.username.toLowerCase()));
  const rest = established.filter((b) => !known.includes(b));
  const near = rest.filter((b) => b.rating <= myRating + 450);
  const far = rest.filter((b) => !near.includes(b));
  const provisional = pool.filter((b) => b.prov && !knownAcceptors.has(b.username.toLowerCase()));
  // Bots that accepted us before first: proven acceptance beats a guess.
  return [...shuffle(known), ...shuffle(near), ...shuffle(far), ...shuffle(provisional)];
}

/** Arabic one-line description of an incoming/outgoing challenge. */
export function challengeText(c: ChallengeLike & {
  challenger?: { name?: string; id?: string; rating?: number };
  destUser?: { name?: string; id?: string };
}): string {
  const who = c.challenger?.name ?? c.challenger?.id ?? c.destUser?.name ?? c.destUser?.id ?? '؟';
  const rating = c.challenger?.rating ? ` (${c.challenger.rating})` : '';
  const clock = c.timeControl?.type === 'clock' && typeof c.timeControl.limit === 'number'
    ? `${c.timeControl.limit / 60}+0` : c.timeControl?.type ?? '';
  return `${who}${rating} · ${c.variant?.key ?? 'standard'} · ${c.speed ?? ''} ${clock} · ${c.rated ? 'مصنّفة' : 'غير مصنّفة'}`;
}

/* ---------- Lichess rate-limit pacing (official API guidance) ----------
 * https://lichess.org/api — "Only make one request at a time. If you
 * receive an HTTP response with a 429 status, you have exceeded one of
 * the rate limits. In most cases, waiting one minute before retrying
 * will be sufficient, but some limits may require longer. Reduce your
 * request frequency before retrying."
 * So: outgoing challenges (bots and AI alike) are serialised, spaced
 * more than a minute apart, and a 429 starts an exponential cooldown
 * during which NO challenge is sent; matchmaking resumes by itself
 * when the cooldown ends instead of stopping. */
export const CHALLENGE_GAP_MS = 65_000;

/** Cooldown after the n-th consecutive 429: 2, 4, 8, 16, then 30 min cap. */
export function rateLimitCooldownMs(streak: number): number {
  const n = Math.max(1, Math.floor(streak) || 1);
  return Math.min(30 * 60_000, 2 * 60_000 * 2 ** (n - 1));
}

/** Milliseconds to wait before the next outgoing challenge may be sent. */
export function challengeWaitMs(
  now: number, lastChallengeAt: number, rateLimitedUntil: number,
): number {
  return Math.max(0, lastChallengeAt + CHALLENGE_GAP_MS - now, rateLimitedUntil - now);
}

export function isRateLimitError(err: unknown): boolean {
  return String(err).includes('429');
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

/* ---------- live chart helpers ---------- */
const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Material balance in pawns from `perspective`'s side, read from a FEN. */
export function materialBalance(fen: string, perspective: 'white' | 'black'): number {
  let score = 0;
  for (const ch of fen.split(' ')[0] ?? '') {
    const v = PIECE_VALUE[ch.toLowerCase()];
    if (v === undefined) continue;
    score += ch === ch.toUpperCase() ? v : -v;
  }
  return perspective === 'white' ? score : -score;
}

/**
 * Engine score from a UCI `info … score cp N` / `score mate N` line, in
 * centipawns from the side to move. Mate maps to a large clamped value.
 * Returns null for lines without a score.
 */
export function parseEngineScore(line: string): number | null {
  const cp = /\bscore cp (-?\d+)/.exec(line);
  if (cp) return Number(cp[1]);
  const mate = /\bscore mate (-?\d+)/.exec(line);
  if (mate) return (Number(mate[1]) >= 0 ? 1 : -1) * 10_000;
  return null;
}
