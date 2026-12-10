/**
 * The rules of chess, written for شطرنج العرب (no third-party rules library).
 * A position is a 64-square mailbox (a1 = 0, h8 = 63). Moves are generated pseudo-legally and
 * kept when the mover's king is not attacked afterwards (copy-make: positions are small).
 * Verified by perft against the standard reference counts and by a differential test.
 */
export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
type File = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h';
type Rank = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8';
export type Square = `${File}${Rank}`;
export interface Piece { type: PieceType; color: Color }

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface Move {
  from: number; to: number;
  piece: PieceType; color: Color;
  captured?: PieceType;
  promotion?: PieceType;
  /** 'ep' en passant, 'k' / 'q' castling, '2' double pawn push. */
  flag?: 'ep' | 'k' | 'q' | '2';
}

export interface Position {
  board: (Piece | null)[];
  turn: Color;
  /** Castling rights as a subset of "KQkq". */
  castling: { K: boolean; Q: boolean; k: boolean; q: boolean };
  /** En passant target square index, or -1. Kept only when an enemy pawn could take (like most tools). */
  ep: number;
  halfmove: number;
  fullmove: number;
}

export const sqName = (i: number): Square => `${'abcdefgh'[i & 7]}${(i >> 3) + 1}` as Square;
export const sqIndex = (s: string): number => (s.charCodeAt(0) - 97) + (Number(s[1]) - 1) * 8;
const fileOf = (i: number) => i & 7;
const rankOf = (i: number) => i >> 3;
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const;
const KING = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const step = (i: number, df: number, dr: number) => {
  const f = fileOf(i) + df, r = rankOf(i) + dr;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
};

// ------------------------------------------------------------------ FEN

const PIECE_OF: Record<string, Piece> = {
  p: { type: 'p', color: 'b' }, n: { type: 'n', color: 'b' }, b: { type: 'b', color: 'b' }, r: { type: 'r', color: 'b' }, q: { type: 'q', color: 'b' }, k: { type: 'k', color: 'b' },
  P: { type: 'p', color: 'w' }, N: { type: 'n', color: 'w' }, B: { type: 'b', color: 'w' }, R: { type: 'r', color: 'w' }, Q: { type: 'q', color: 'w' }, K: { type: 'k', color: 'w' },
};
const letter = (p: Piece) => (p.color === 'w' ? p.type.toUpperCase() : p.type);

/** Null when the FEN is a playable position, otherwise a short reason. */
export function fenError(fen: string): string | null {
  const t = fen.trim().split(/\s+/);
  if (t.length !== 6) return 'a FEN has 6 space-separated fields';
  if (!/^[1-9]\d*$/.test(t[5]!)) return 'move number must be a positive integer';
  if (!/^\d+$/.test(t[4]!)) return 'half-move clock must be a non-negative integer';
  if (!/^(-|[a-h][36])$/.test(t[3]!)) return 'invalid en passant square';
  if (!/^(-|K?Q?k?q?)$/.test(t[2]!) || t[2] === '') return 'invalid castling rights';
  if (!/^[wb]$/.test(t[1]!)) return 'side to move must be w or b';
  const rows = t[0]!.split('/');
  if (rows.length !== 8) return 'the board needs 8 ranks';
  for (const row of rows) {
    let n = 0, prevDigit = false;
    for (const ch of row) {
      if (/\d/.test(ch)) { if (prevDigit) return 'consecutive digits in a rank'; n += Number(ch); prevDigit = true; }
      else if (PIECE_OF[ch]) { n += 1; prevDigit = false; }
      else return `invalid piece "${ch}"`;
    }
    if (n !== 8) return 'each rank must have 8 squares';
  }
  if (t[3] !== '-' && ((t[3]![1] === '3' && t[1] === 'w') || (t[3]![1] === '6' && t[1] === 'b'))) return 'en passant square does not match the side to move';
  const kings = { K: 0, k: 0 };
  for (const ch of t[0]!) if (ch === 'K' || ch === 'k') kings[ch]++;
  if (kings.K !== 1 || kings.k !== 1) return 'each side needs exactly one king';
  if (/[pP]/.test(rows[0]! + rows[7]!)) return 'pawns cannot stand on the first or last rank';
  return null;
}

export function parseFen(fen: string): Position {
  const err = fenError(fen);
  if (err) throw new Error(`Invalid FEN: ${err}`);
  const [placement, turn, cast, ep, half, full] = fen.trim().split(/\s+/) as [string, Color, string, string, string, string];
  const board: (Piece | null)[] = new Array(64).fill(null);
  placement.split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else { board[(7 - i) * 8 + f] = { ...PIECE_OF[ch]! }; f++; }
    }
  });
  const pos: Position = {
    board, turn,
    castling: { K: cast.includes('K'), Q: cast.includes('Q'), k: cast.includes('k'), q: cast.includes('q') },
    ep: ep === '-' ? -1 : sqIndex(ep), halfmove: Number(half), fullmove: Number(full),
  };
  // Rights without the pieces in place are dropped, as is an en passant square nobody can use.
  const at = (s: string, t: PieceType, c: Color) => { const p = board[sqIndex(s)]; return p?.type === t && p.color === c; };
  if (!at('e1', 'k', 'w')) { pos.castling.K = false; pos.castling.Q = false; }
  if (!at('e8', 'k', 'b')) { pos.castling.k = false; pos.castling.q = false; }
  if (!at('h1', 'r', 'w')) pos.castling.K = false;
  if (!at('a1', 'r', 'w')) pos.castling.Q = false;
  if (!at('h8', 'r', 'b')) pos.castling.k = false;
  if (!at('a8', 'r', 'b')) pos.castling.q = false;
  if (pos.ep >= 0 && !epUsable(pos, pos.ep)) pos.ep = -1;
  return pos;
}

export function toFen(p: Position): string {
  const rows: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const pc = p.board[r * 8 + f];
      if (!pc) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += letter(pc);
    }
    rows.push(row + (empty ? empty : ''));
  }
  const c = p.castling;
  const cast = `${c.K ? 'K' : ''}${c.Q ? 'Q' : ''}${c.k ? 'k' : ''}${c.q ? 'q' : ''}` || '-';
  return `${rows.join('/')} ${p.turn} ${cast} ${p.ep >= 0 ? sqName(p.ep) : '-'} ${p.halfmove} ${p.fullmove}`;
}

/** The FEN without the move counters: identical positions for the repetition rule. */
export const positionKey = (p: Position) => toFen(p).split(' ').slice(0, 4).join(' ');

/** Whether a pawn of the side to move stands beside the pawn that just passed `ep`. */
function epUsable(p: Position, ep: number): boolean {
  const pawnSq = p.turn === 'w' ? ep - 8 : ep + 8;
  for (const df of [-1, 1]) {
    const s = step(pawnSq, df, 0);
    const pc = s >= 0 ? p.board[s] : null;
    if (pc && pc.type === 'p' && pc.color === p.turn) return true;
  }
  return false;
}

// ------------------------------------------------------------------ attacks and moves

/** Is square `sq` attacked by any piece of colour `by`? */
export function attacked(p: Position, sq: number, by: Color): boolean {
  const b = p.board;
  const is = (s: number, t: PieceType) => { const pc = s >= 0 ? b[s] : null; return !!pc && pc.color === by && pc.type === t; };
  const dir = by === 'w' ? -1 : 1; // a white pawn attacks from one rank below
  if (is(step(sq, -1, dir), 'p') || is(step(sq, 1, dir), 'p')) return true;
  for (const [df, dr] of KNIGHT) if (is(step(sq, df, dr), 'n')) return true;
  for (const [df, dr] of KING) if (is(step(sq, df, dr), 'k')) return true;
  const slide = (dirs: readonly (readonly [number, number])[], a: PieceType, c: PieceType) => {
    for (const [df, dr] of dirs) {
      let s = step(sq, df, dr);
      while (s >= 0) {
        const pc = b[s];
        if (pc) { if (pc.color === by && (pc.type === a || pc.type === c)) return true; break; }
        s = step(s, df, dr);
      }
    }
    return false;
  };
  return slide(DIAG, 'b', 'q') || slide(ORTH, 'r', 'q');
}

export function kingSquare(p: Position, c: Color): number {
  for (let i = 0; i < 64; i++) { const pc = p.board[i]; if (pc && pc.type === 'k' && pc.color === c) return i; }
  return -1;
}
export const inCheck = (p: Position, c: Color = p.turn) => { const k = kingSquare(p, c); return k >= 0 && attacked(p, k, other(c)); };

function pseudoMoves(p: Position): Move[] {
  const out: Move[] = [];
  const b = p.board, us = p.turn, them = other(us);
  for (let from = 0; from < 64; from++) {
    const pc = b[from];
    if (!pc || pc.color !== us) continue;
    const add = (to: number, extra: Partial<Move> = {}) => {
      const cap = b[to];
      out.push({ from, to, piece: pc.type, color: us, ...(cap ? { captured: cap.type } : {}), ...extra });
    };
    const target = (to: number) => to >= 0 && b[to]?.color !== us;
    switch (pc.type) {
      case 'p': {
        const dir = us === 'w' ? 1 : -1;
        const last = us === 'w' ? 7 : 0, home = us === 'w' ? 1 : 6;
        const promo = (to: number, extra: Partial<Move> = {}) => {
          if (rankOf(to) === last) for (const t of ['q', 'r', 'b', 'n'] as const) add(to, { ...extra, promotion: t });
          else add(to, extra);
        };
        const one = step(from, 0, dir);
        if (one >= 0 && !b[one]) {
          promo(one);
          const two = step(from, 0, 2 * dir);
          if (rankOf(from) === home && !b[two]) add(two, { flag: '2' });
        }
        for (const df of [-1, 1]) {
          const to = step(from, df, dir);
          if (to < 0) continue;
          if (b[to] && b[to]!.color === them) promo(to);
          else if (to === p.ep) out.push({ from, to, piece: 'p', color: us, captured: 'p', flag: 'ep' });
        }
        break;
      }
      case 'n': for (const [df, dr] of KNIGHT) { const to = step(from, df, dr); if (target(to)) add(to); } break;
      case 'k': {
        for (const [df, dr] of KING) { const to = step(from, df, dr); if (target(to)) add(to); }
        const r = us === 'w' ? 0 : 56;
        if (from === r + 4 && !attacked(p, from, them)) {
          const [ks, qs] = us === 'w' ? [p.castling.K, p.castling.Q] : [p.castling.k, p.castling.q];
          if (ks && !b[r + 5] && !b[r + 6] && !attacked(p, r + 5, them)) add(r + 6, { flag: 'k' });
          if (qs && !b[r + 3] && !b[r + 2] && !b[r + 1] && !attacked(p, r + 3, them)) add(r + 2, { flag: 'q' });
        }
        break;
      }
      default: {
        const dirs = pc.type === 'b' ? DIAG : pc.type === 'r' ? ORTH : KING;
        for (const [df, dr] of dirs) {
          let to = step(from, df, dr);
          while (to >= 0) {
            if (b[to]) { if (b[to]!.color === them) add(to); break; }
            add(to);
            to = step(to, df, dr);
          }
        }
      }
    }
  }
  return out;
}

/** The position after a move (the move is assumed pseudo-legal). */
export function makeMove(p: Position, m: Move): Position {
  const b = p.board.slice();
  const us = p.turn, them = other(us);
  const pc = b[m.from]!;
  b[m.from] = null;
  if (m.flag === 'ep') b[us === 'w' ? m.to - 8 : m.to + 8] = null;
  b[m.to] = m.promotion ? { type: m.promotion, color: us } : pc;
  if (m.flag === 'k') { b[m.to + 1] = null; b[m.to - 1] = { type: 'r', color: us }; }
  if (m.flag === 'q') { b[m.to - 2] = null; b[m.to + 1] = { type: 'r', color: us }; }
  const c = { ...p.castling };
  if (pc.type === 'k') { if (us === 'w') { c.K = false; c.Q = false; } else { c.k = false; c.q = false; } }
  for (const s of [m.from, m.to]) {
    if (s === 0) c.Q = false; if (s === 7) c.K = false; if (s === 56) c.q = false; if (s === 63) c.k = false;
  }
  const next: Position = {
    board: b, turn: them, castling: c, ep: -1,
    halfmove: pc.type === 'p' || m.captured ? 0 : p.halfmove + 1,
    fullmove: us === 'b' ? p.fullmove + 1 : p.fullmove,
  };
  if (m.flag === '2') { const ep = (m.from + m.to) / 2; if (epUsable(next, ep)) next.ep = ep; }
  return next;
}

export function legalMoves(p: Position): Move[] {
  return pseudoMoves(p).filter((m) => !inCheck(makeMove(p, m), p.turn));
}

export const moveUci = (m: Move) => `${sqName(m.from)}${sqName(m.to)}${m.promotion ?? ''}`;

// ------------------------------------------------------------------ SAN

/** Standard algebraic notation of a legal move, with + or #. */
export function san(p: Position, m: Move, legal: Move[] = legalMoves(p)): string {
  let s: string;
  if (m.flag === 'k') s = 'O-O';
  else if (m.flag === 'q') s = 'O-O-O';
  else if (m.piece === 'p') {
    s = m.captured ? `${'abcdefgh'[fileOf(m.from)]}x${sqName(m.to)}` : sqName(m.to);
    if (m.promotion) s += `=${m.promotion.toUpperCase()}`;
  } else {
    const rivals = legal.filter((x) => x.piece === m.piece && x.to === m.to && x.from !== m.from);
    let dis = '';
    if (rivals.length) {
      if (!rivals.some((x) => fileOf(x.from) === fileOf(m.from))) dis = 'abcdefgh'[fileOf(m.from)]!;
      else if (!rivals.some((x) => rankOf(x.from) === rankOf(m.from))) dis = String(rankOf(m.from) + 1);
      else dis = sqName(m.from);
    }
    s = `${m.piece.toUpperCase()}${dis}${m.captured ? 'x' : ''}${sqName(m.to)}`;
  }
  const after = makeMove(p, m);
  if (inCheck(after)) s += legalMoves(after).length ? '+' : '#';
  return s;
}

/**
 * Find the legal move a SAN token names. Lenient like a human reader: ignores + # ! ? marks,
 * accepts 0-0, "e8Q" or "e8=Q", over-disambiguation ("Ngf3", "Ng1f3") and a missing "x".
 */
export function moveFromSan(p: Position, token: string, legal: Move[] = legalMoves(p)): Move | null {
  const t = token.replace(/[+#!?]+$/g, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
  if (t === 'O-O' || t === 'O-O-O') return legal.find((m) => m.flag === (t === 'O-O' ? 'k' : 'q')) ?? null;
  const r = /^([NBRQK])?([a-h])?([1-8])?x?-?([a-h][1-8])(?:=?([NBRQnbrq]))?$/.exec(t);
  if (!r) return null;
  const piece = (r[1]?.toLowerCase() ?? 'p') as PieceType;
  const to = sqIndex(r[4]!);
  const promo = r[5]?.toLowerCase() as PieceType | undefined;
  const hits = legal.filter((m) => m.piece === piece && m.to === to
    && (!r[2] || fileOf(m.from) === r[2].charCodeAt(0) - 97)
    && (!r[3] || rankOf(m.from) === Number(r[3]) - 1)
    && (m.promotion ?? undefined) === (promo ?? (m.promotion ? 'q' : undefined)));
  if (hits.length === 1) return hits[0]!;
  // "Bc4" style tokens that could be read as a pawn file ("b"…) are already excluded by the regex.
  return null;
}

// ------------------------------------------------------------------ draws

/** Dead positions the usual way: K v K, K+minor v K, and bishops all on one colour. */
export function insufficientMaterial(p: Position): boolean {
  let n = 0, knights = 0, bishops = 0;
  const bishopColours = new Set<number>();
  for (let i = 0; i < 64; i++) {
    const pc = p.board[i];
    if (!pc) continue;
    n++;
    if (pc.type === 'b') { bishops++; bishopColours.add((fileOf(i) + rankOf(i)) & 1); }
    if (pc.type === 'n') knights++;
  }
  if (n === 2) return true;
  if (n === 3 && (bishops === 1 || knights === 1)) return true;
  return bishops > 0 && n === bishops + 2 && bishopColours.size === 1;
}
