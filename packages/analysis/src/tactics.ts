/**
 * Tactical motifs (doc 2.4): what a move creates on the board. Pure geometry on the position
 * after the move, compared with the position before it so only new motifs are reported.
 *
 * Detected: check, double check, fork, pin (absolute and relative), skewer, discovered attack,
 * discovered check, and pieces left en prise. Not yet: removal of the defender, deflection,
 * decoy, intermezzo (they need search lines, not one position).
 */
import {
  applyUci, attackersOf, attacksFrom, boardFromFen, kingSquare, opposite, ray, slideDirs, sqIndex, sqName, VALUE,
  type Board, type Color,
} from './board.ts';

export type MotifKind = 'check' | 'double-check' | 'fork' | 'pin' | 'skewer' | 'discovered-attack' | 'discovered-check';

export const MOTIF_AR: Record<MotifKind, string> = {
  check: 'كش', 'double-check': 'كش مزدوج', fork: 'شوكة', pin: 'تثبيت', skewer: 'سيخ',
  'discovered-attack': 'هجوم مكشوف', 'discovered-check': 'كش مكشوف',
};

export interface Motif {
  kind: MotifKind;
  /** Square of the attacking piece. */
  by: string;
  /** Attacked squares (fork targets; pinned/skewered piece then the piece behind). */
  targets: string[];
  /** Pin against the king: the pinned piece may not move at all. */
  absolute?: boolean;
}

const isValuable = (b: Board, s: number) => {
  const p = b[s];
  return !!p && (p.type === 'k' || VALUE[p.type] >= 3);
};

/** Enemy pieces worth attacking from `s`: the king, anything worth more, or anything undefended. */
function forkTargets(b: Board, s: number): number[] {
  const me = b[s]!;
  const enemy = opposite(me.color);
  return attacksFrom(b, s).filter((t) => {
    const p = b[t];
    if (!p || p.color !== enemy) return false;
    if (p.type === 'k') return true;
    if (p.type === 'p') return false;
    return VALUE[p.type] > VALUE[me.type] || attackersOf(b, t, enemy).length === 0;
  });
}

/** Pins and skewers by `side`'s sliders, keyed so before/after can be compared. */
function lineMotifs(b: Board, side: Color): Map<string, Motif> {
  const out = new Map<string, Motif>();
  const enemy = opposite(side);
  for (let s = 0; s < 64; s++) {
    const p = b[s];
    if (!p || p.color !== side) continue;
    for (const [df, dr] of slideDirs(p.type)) {
      const { first, second } = ray(b, s, df, dr);
      if (first == null || second == null) continue;
      const a = b[first]!, c = b[second]!;
      if (a.color !== enemy || c.color !== enemy) continue;
      // Pin: the front piece is worth less than what it shields (the king, or something at least
      // as valuable as the pinning piece, so taking through is a real threat).
      if (VALUE[c.type] > VALUE[a.type] && (c.type === 'k' || VALUE[c.type] >= VALUE[p.type])) {
        out.set(`pin:${s}:${first}`, { kind: 'pin', by: sqName(s), targets: [sqName(first), sqName(second)], absolute: c.type === 'k' });
      } else if (VALUE[a.type] > VALUE[c.type] && (a.type === 'k' || VALUE[a.type] > VALUE[p.type]) && (isValuable(b, second) || attackersOf(b, second, enemy).length === 0)) {
        out.set(`skewer:${s}:${first}`, { kind: 'skewer', by: sqName(s), targets: [sqName(first), sqName(second)] });
      }
    }
  }
  return out;
}

/** Motifs the move `uci` creates for the side that plays it, in the position `fen`. */
export function motifsOfMove(fen: string, uci: string): Motif[] {
  const before = boardFromFen(fen);
  const moved = before[sqIndex(uci.slice(0, 2))];
  if (!moved) return [];
  const me = moved.color, enemy = opposite(me);
  const after = applyUci(before, uci);
  const to = sqIndex(uci.slice(2, 4));
  const out: Motif[] = [];

  // Checks: by the moved piece, or uncovered by it.
  const k = kingSquare(after, enemy);
  const checkers = k >= 0 ? attackersOf(after, k, me) : [];
  const discoveredCheckers = checkers.filter((s) => s !== to);
  if (checkers.length >= 2) out.push({ kind: 'double-check', by: sqName(to), targets: [sqName(k)] });
  else if (discoveredCheckers.length) out.push({ kind: 'discovered-check', by: sqName(discoveredCheckers[0]!), targets: [sqName(k)] });
  else if (checkers.length) out.push({ kind: 'check', by: sqName(to), targets: [sqName(k)] });

  // Fork: the moved piece hits two or more worthwhile targets.
  const ft = forkTargets(after, to);
  if (ft.length >= 2) out.push({ kind: 'fork', by: sqName(to), targets: ft.map(sqName) });

  // Discovered attack: another of our pieces now hits a valuable piece it did not hit before.
  for (let s = 0; s < 64; s++) {
    const p = after[s];
    if (!p || p.color !== me || s === to || !slideDirs(p.type).length) continue;
    const was = new Set(attacksFrom(before, s));
    const hits = attacksFrom(after, s).filter((t) => !was.has(t) && after[t]?.color === enemy && after[t]!.type !== 'k' && VALUE[after[t]!.type] >= 3);
    if (hits.length) out.push({ kind: 'discovered-attack', by: sqName(s), targets: hits.map(sqName) });
  }

  // New pins and skewers.
  const old = lineMotifs(before, me);
  for (const [key, m] of lineMotifs(after, me)) if (!old.has(key)) out.push(m);
  return out;
}

export interface Hanging { square: string; piece: string; /** Cheapest attacker's value, 0 if none. */ attackerValue: number; defended: boolean }

/** `side`'s pieces that the opponent can win: undefended and attacked, or attacked by something cheaper. */
export function hangingPieces(fen: string, side: Color): Hanging[] {
  const b = boardFromFen(fen);
  const enemy = opposite(side);
  const out: Hanging[] = [];
  for (let s = 0; s < 64; s++) {
    const p = b[s];
    if (!p || p.color !== side || p.type === 'k') continue;
    const att = attackersOf(b, s, enemy);
    if (!att.length) continue;
    const cheapest = Math.min(...att.map((a) => VALUE[b[a]!.type]));
    const defended = attackersOf(b, s, side).length > 0;
    if (!defended || cheapest < VALUE[p.type]) out.push({ square: sqName(s), piece: p.type, attackerValue: cheapest, defended });
  }
  return out;
}

/** Describe motifs in Arabic, e.g. «شوكة على الملك والوزير». */
export function describeMotif(m: Motif, fen: string, uci: string): string {
  const after = applyUci(boardFromFen(fen), uci);
  const name = (sq: string) => PIECE_AR[after[sqIndex(sq)]?.type ?? 'p'];
  if (m.kind === 'fork') return `${MOTIF_AR.fork} على ${m.targets.map(name).join(' و')}`;
  if (m.kind === 'pin') return `${MOTIF_AR.pin} ${name(m.targets[0]!)} أمام ${name(m.targets[1]!)}`;
  if (m.kind === 'skewer') return `${MOTIF_AR.skewer} على ${name(m.targets[0]!)} ومن خلفه ${name(m.targets[1]!)}`;
  if (m.kind === 'discovered-attack') return `${MOTIF_AR['discovered-attack']} على ${m.targets.map(name).join(' و')}`;
  return MOTIF_AR[m.kind];
}

export const PIECE_AR: Record<string, string> = { p: 'البيدق', n: 'الحصان', b: 'الفيل', r: 'القلعة', q: 'الوزير', k: 'الملك' };
