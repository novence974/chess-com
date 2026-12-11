/**
 * Player intelligence profile (doc 5.1, 5.3, 5.8 and 4.1/4.2): what the analysis reports say
 * about one player across games, and how it changes over time. Recurring problems are told
 * apart from problems that have gone away by comparing recent games with earlier ones.
 */
import type { GameReport, MistakeKind, MotifKind, Phase, Skill } from '@arab-chess/analysis';
import { FAST_MS, findingsOf, SKILL_AR } from '@arab-chess/analysis';

export type Side = 'w' | 'b';

/** One reviewed game seen from one player's side. */
export interface PlayerGame { report: GameReport; side: Side; at: number; result?: 'win' | 'loss' | 'draw' }

export type Trend = 'persistent' | 'improving' | 'new' | 'gone' | 'stable';

export interface WeaknessStat {
  kind: MistakeKind;
  /** Errors of this kind per game, over all games. */
  perGame: number;
  /** Per game in the recent window vs the earlier games. */
  recent: number;
  earlier: number;
  trend: Trend;
  total: number;
}

/** One skill from the detectors, over games: findings per game, weighted by severity (1 to 3). */
export interface SkillStat { skill: Skill; perGame: number; recent: number; earlier: number; trend: Trend; total: number }

export interface PlayerProfile {
  games: number;
  /** Accuracy per game, oldest first. */
  accuracy: number[];
  averageAccuracy: number | null;
  /** Accuracy recent window minus earlier games (positive = better). */
  accuracyChange: number | null;
  phases: Record<Phase, number | null>;
  weaknesses: WeaknessStat[];
  /** Skills the detectors measure, weakest (most weighted findings recently) first. */
  skills: SkillStat[];
  /** Tactical patterns the player missed or walked into, by motif. */
  motifs: Partial<Record<MotifKind, number>>;
  /** Share of the player's big errors made in under three seconds. */
  hastyShare: number | null;
  /** Errors (mistake/blunder) per game. */
  errorsPerGame: number;
}

export const RECENT = 5;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function trendOf(recent: number, earlier: number, hasEarlier: boolean): Trend {
  if (!hasEarlier) return recent > 0 ? 'persistent' : 'stable';
  if (earlier === 0 && recent > 0) return 'new';
  if (earlier > 0 && recent === 0) return 'gone';
  if (recent <= earlier * 0.6) return 'improving';
  if (recent > 0) return 'persistent';
  return 'stable';
}

export function buildProfile(input: PlayerGame[]): PlayerProfile {
  const games = [...input].sort((a, b) => a.at - b.at);
  const recentGames = games.slice(-RECENT);
  const earlierGames = games.slice(0, Math.max(0, games.length - RECENT));
  const mine = (g: PlayerGame) => g.report.moves.filter((m) => m.mover === g.side);
  const isBig = (grade: string) => grade === 'mistake' || grade === 'blunder';

  const accuracy = games.map((g) => g.report.sides[g.side].accuracy).filter((x): x is number => x != null);
  const accRecent = avg(recentGames.map((g) => g.report.sides[g.side].accuracy).filter((x): x is number => x != null));
  const accEarlier = avg(earlierGames.map((g) => g.report.sides[g.side].accuracy).filter((x): x is number => x != null));

  const phaseAcc = (p: Phase) => avg(games.map((g) => g.report.sides[g.side].phases?.[p]).filter((x): x is number => x != null));

  const count = (gs: PlayerGame[], kind: MistakeKind) => gs.reduce((n, g) => n + mine(g).filter((m) => m.kind === kind).length, 0);
  const kinds = new Set<MistakeKind>();
  for (const g of games) for (const m of mine(g)) if (m.kind) kinds.add(m.kind);
  const weaknesses: WeaknessStat[] = [...kinds].map((kind) => {
    const total = count(games, kind);
    const recent = recentGames.length ? count(recentGames, kind) / recentGames.length : 0;
    const earlier = earlierGames.length ? count(earlierGames, kind) / earlierGames.length : 0;
    return { kind, total, perGame: total / Math.max(1, games.length), recent, earlier, trend: trendOf(recent, earlier, earlierGames.length > 0) };
  }).sort((a, b) => b.recent - a.recent || b.total - a.total);

  const weight = (gs: PlayerGame[], skill: Skill) => gs.reduce((n, g) => n + findingsOf(g.report, g.side).filter((f) => f.skill === skill).reduce((a, f) => a + f.severity, 0), 0);
  const skills: SkillStat[] = (Object.keys(SKILL_AR) as Skill[]).map((skill) => {
    const total = weight(games, skill);
    const recent = recentGames.length ? weight(recentGames, skill) / recentGames.length : 0;
    const earlier = earlierGames.length ? weight(earlierGames, skill) / earlierGames.length : 0;
    return { skill, total, perGame: total / Math.max(1, games.length), recent, earlier, trend: trendOf(recent, earlier, earlierGames.length > 0) };
  }).filter((x) => x.total > 0).sort((a, b) => b.recent - a.recent || b.total - a.total);

  const motifs: Partial<Record<MotifKind, number>> = {};
  for (const g of games) for (const m of mine(g)) for (const x of m.errorMotifs ?? []) if (x.kind !== 'check') motifs[x.kind] = (motifs[x.kind] ?? 0) + 1;

  const bigErrors = games.flatMap((g) => mine(g).filter((m) => isBig(m.grade)));
  const timed = bigErrors.filter((m) => m.spentMs != null);
  return {
    games: games.length,
    accuracy,
    averageAccuracy: avg(accuracy),
    accuracyChange: accRecent != null && accEarlier != null ? Math.round((accRecent - accEarlier) * 10) / 10 : null,
    phases: { opening: phaseAcc('opening'), middlegame: phaseAcc('middlegame'), endgame: phaseAcc('endgame') },
    weaknesses,
    skills,
    motifs,
    hastyShare: timed.length >= 3 ? timed.filter((m) => m.spentMs! < FAST_MS).length / timed.length : null,
    errorsPerGame: bigErrors.length / Math.max(1, games.length),
  };
}
