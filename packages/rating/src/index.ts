/**
 * Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2013), implemented for شطرنج العرب.
 * Ratings are kept per category (bullet, blitz, rapid, classical). Each finished game updates
 * both players at once (a rating period of one game, as most online servers do), and the
 * deviation grows with inactivity so returning players move faster.
 */
export type Category = 'bullet' | 'blitz' | 'rapid' | 'classical';

export interface Rating {
  rating: number;
  /** Rating deviation: uncertainty. A new player starts at 350. */
  rd: number;
  /** Volatility. */
  vol: number;
  games: number;
  /** Epoch ms of the last rated game (for RD growth over idle time). */
  lastAt?: number;
}

export const DEFAULT_RATING: Rating = { rating: 1500, rd: 350, vol: 0.06, games: 0 };
/** System constant: how much volatility may change. 0.3 to 1.2; smaller is steadier. */
export const TAU = 0.5;
const SCALE = 173.7178;
const MAX_RD = 350, MIN_RD = 45;
/** RD grows back to full uncertainty over about a year of inactivity. */
const IDLE_C2 = (MAX_RD ** 2 - 50 ** 2) / 365;
const DAY = 86_400_000;

/** A rating counts as established (shown without "?" and used on leaderboards) below this RD. */
export const PROVISIONAL_RD = 110;
export const isProvisional = (r: Rating) => r.rd > PROVISIONAL_RD;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muj: number, phij: number) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

/** Rating deviation after `days` without games. */
export function idleRd(rd: number, days: number): number {
  return Math.min(MAX_RD, Math.sqrt(rd * rd + IDLE_C2 * Math.max(0, days)));
}

export interface Result { opponent: Pick<Rating, 'rating' | 'rd'>; /** 1 win, 0.5 draw, 0 loss */ score: number }

/** Glicko-2 update of one player over one rating period with these results. */
export function update(p: Rating, results: Result[], at?: number): Rating {
  const rd0 = p.lastAt != null && at != null ? idleRd(p.rd, (at - p.lastAt) / DAY) : p.rd;
  const mu = (p.rating - 1500) / SCALE, phi = rd0 / SCALE, sigma = p.vol;
  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + sigma * sigma);
    return { ...p, rd: Math.min(MAX_RD, phiStar * SCALE) };
  }
  let vInv = 0, deltaSum = 0;
  for (const r of results) {
    const muj = (r.opponent.rating - 1500) / SCALE, phij = r.opponent.rd / SCALE;
    const e = E(mu, muj, phij);
    vInv += g(phij) ** 2 * e * (1 - e);
    deltaSum += g(phij) * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // New volatility: Illinois algorithm on f(x).
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let A = a, B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else { let k = 1; while (f(a - k * TAU) < 0) k++; B = a - k * TAU; }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA), fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const sigmaNew = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * deltaSum;
  return {
    rating: muNew * SCALE + 1500,
    rd: Math.max(MIN_RD, Math.min(MAX_RD, phiNew * SCALE)),
    vol: sigmaNew,
    games: p.games + results.length,
    lastAt: at ?? p.lastAt,
  };
}

/** Both players after one game. `score` is White's: 1, 0.5 or 0. */
export function rateGame(white: Rating, black: Rating, score: number, at?: number): { white: Rating; black: Rating } {
  return {
    white: update(white, [{ opponent: black, score }], at),
    black: update(black, [{ opponent: white, score: 1 - score }], at),
  };
}

/** Expected score of A against B (for matchmaking and display). */
export function expected(a: Pick<Rating, 'rating' | 'rd'>, b: Pick<Rating, 'rating' | 'rd'>): number {
  return E((a.rating - 1500) / SCALE, (b.rating - 1500) / SCALE, Math.sqrt(a.rd ** 2 + b.rd ** 2) / SCALE);
}

/** Category of a time control from its estimated duration (initial + 40 × increment), as Lichess does. */
export function categoryOf(initialMs: number, incrementMs: number): Category {
  const est = initialMs / 1000 + (40 * incrementMs) / 1000;
  return est < 180 ? 'bullet' : est < 480 ? 'blitz' : est < 1500 ? 'rapid' : 'classical';
}
