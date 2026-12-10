/**
 * A minimal, self-contained board model for analysis: piece placement from FEN and attack
 * geometry (who attacks a square, what lies along a line). Written for the project, with no
 * third-party rules library, so the tactical analysis owns its own logic.
 *
 * Squares are 0..63, a1 = 0, h1 = 7, a8 = 56.
 */
export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export interface BPiece { type: PieceType; color: Color }
export type Board = (BPiece | null)[];

/** Conventional material values; the king is priceless for tactics. */
export const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export const sqName = (s: number) => `${'abcdefgh'[s & 7]}${(s >> 3) + 1}`;
export const sqIndex = (name: string) => (name.charCodeAt(0) - 97) + (name.charCodeAt(1) - 49) * 8;
const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
export const opposite = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export function boardFromFen(fen: string): Board {
  const b: Board = new Array(64).fill(null);
  const rows = (fen.split(' ')[0] ?? '').split('/');
  for (let i = 0; i < 8; i++) {
    const rank = 7 - i;
    let file = 0;
    for (const ch of rows[i] ?? '') {
      if (ch >= '1' && ch <= '8') { file += Number(ch); continue; }
      const lower = ch.toLowerCase() as PieceType;
      b[rank * 8 + file] = { type: lower, color: ch === lower ? 'b' : 'w' };
      file++;
    }
  }
  return b;
}

export const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const;
const KING = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
export const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
export const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Directions a sliding piece moves along (empty for non-sliders). */
export function slideDirs(t: PieceType): readonly (readonly [number, number])[] {
  return t === 'r' ? ORTHO : t === 'b' ? DIAG : t === 'q' ? [...ORTHO, ...DIAG] : [];
}

/** Squares the piece on `s` attacks (pseudo-legal: pins are ignored, as attacks are). */
export function attacksFrom(b: Board, s: number): number[] {
  const p = b[s];
  if (!p) return [];
  const f = s & 7, r = s >> 3;
  const out: number[] = [];
  if (p.type === 'p') {
    const dr = p.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) if (onBoard(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
    return out;
  }
  if (p.type === 'n' || p.type === 'k') {
    for (const [df, dr] of p.type === 'n' ? KNIGHT : KING) if (onBoard(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
    return out;
  }
  for (const [df, dr] of slideDirs(p.type)) {
    let ff = f + df, rr = r + dr;
    while (onBoard(ff, rr)) {
      const t = rr * 8 + ff;
      out.push(t);
      if (b[t]) break;
      ff += df; rr += dr;
    }
  }
  return out;
}

/** Squares of `color`'s pieces that attack `s`. */
export function attackersOf(b: Board, s: number, color: Color): number[] {
  const out: number[] = [];
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (p && p.color === color && attacksFrom(b, i).includes(s)) out.push(i);
  }
  return out;
}

/** The first two pieces met walking from `s` in direction (df, dr), with their squares. */
export function ray(b: Board, s: number, df: number, dr: number): { first: number | null; second: number | null } {
  let f = (s & 7) + df, r = (s >> 3) + dr;
  let first: number | null = null;
  while (onBoard(f, r)) {
    const t = r * 8 + f;
    if (b[t]) { if (first == null) first = t; else return { first, second: t }; }
    f += df; r += dr;
  }
  return { first, second: null };
}

export function kingSquare(b: Board, c: Color): number {
  return b.findIndex((p) => p?.type === 'k' && p.color === c);
}

/** Apply a UCI move to a copy of the board (castling moves the rook; en passant removes the pawn). */
export function applyUci(b: Board, uci: string): Board {
  const n = b.slice();
  const from = sqIndex(uci.slice(0, 2)), to = sqIndex(uci.slice(2, 4));
  const p = n[from];
  if (!p) return n;
  if (p.type === 'p' && (from & 7) !== (to & 7) && !n[to]) n[(from & ~7) | (to & 7)] = null;
  if (p.type === 'k' && Math.abs((from & 7) - (to & 7)) === 2) {
    const rookFrom = (to & 7) === 6 ? (from | 7) : (from & ~7);
    const rookTo = (to & 7) === 6 ? from + 1 : from - 1;
    n[rookTo] = n[rookFrom] ?? null; n[rookFrom] = null;
  }
  n[to] = uci.length > 4 ? { type: uci[4] as PieceType, color: p.color } : p;
  n[from] = null;
  return n;
}

export function materialOf(b: Board, side: Color): number {
  let s = 0;
  for (const p of b) if (p && p.type !== 'k') s += (p.color === side ? 1 : -1) * VALUE[p.type];
  return s;
}
