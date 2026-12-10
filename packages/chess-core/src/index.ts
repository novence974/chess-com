/**
 * @arab-chess/chess-core
 * The single source of truth for game state. No rendering, no DOM, no network.
 * The same package runs in the browser and (later) on the authoritative server.
 */
import {
  START_FEN, fenError, parseFen, toFen, positionKey, legalMoves, makeMove, moveUci, san as sanOf, moveFromSan,
  inCheck, insufficientMaterial, sqName, sqIndex,
  type Color, type PieceType, type Square, type Piece, type Position, type Move,
} from './rules.ts';

export { START_FEN, fenError };
export type { Color, PieceType, Square, Piece };

export interface MoveResult {
  from: Square;
  to: Square;
  san: string;
  uci: string;
  color: Color;
  piece: PieceType;
  captured?: PieceType;
  /** Square the captured piece stood on (differs from `to` for en passant). */
  captureSquare?: Square;
  promotion?: PieceType;
  /** Rook relocation for castling. */
  castle?: { rookFrom: Square; rookTo: Square };
  fenAfter: string;
}

export type GameStatus =
  | { kind: 'playing'; check: boolean }
  | { kind: 'checkmate'; winner: Color }
  | { kind: 'draw'; reason: 'stalemate' | 'threefold' | 'fifty-move' | 'insufficient-material' };

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export function squareOf(file: number, rank: number): Square {
  return `${FILES[file]}${rank + 1}` as Square;
}
export function fileRankOf(sq: Square): { file: number; rank: number } {
  return { file: sq.charCodeAt(0) - 97, rank: Number(sq[1]) - 1 };
}

interface Ply { before: Position; move: Move; san: string; after: Position }

function toResult(p: Ply): MoveResult {
  const m = p.move;
  const r: MoveResult = {
    from: sqName(m.from), to: sqName(m.to), san: p.san, uci: moveUci(m), color: m.color,
    piece: m.piece, fenAfter: toFen(p.after),
  };
  if (m.captured) {
    r.captured = m.captured;
    r.captureSquare = m.flag === 'ep' ? sqName(m.color === 'w' ? m.to - 8 : m.to + 8) : sqName(m.to);
  }
  if (m.promotion) r.promotion = m.promotion;
  if (m.flag === 'k' || m.flag === 'q') {
    const rank = sqName(m.from)[1];
    r.castle = m.flag === 'k'
      ? { rookFrom: `h${rank}` as Square, rookTo: `f${rank}` as Square }
      : { rookFrom: `a${rank}` as Square, rookTo: `d${rank}` as Square };
  }
  return r;
}

/** A game: the start position, the moves played, and the rules (our own, see rules.ts). */
export class ChessGame {
  /** The position the game started from (standard start unless set up from a FEN). */
  readonly startFen: string;
  private start: Position;
  private plies: Ply[] = [];
  private pos: Position;
  private legalCache: Move[] | null = null;
  constructor(fen?: string) {
    this.start = parseFen(fen ?? START_FEN);
    this.pos = this.start;
    this.startFen = toFen(this.start);
  }

  private get legal(): Move[] { return (this.legalCache ??= legalMoves(this.pos)); }

  get fen(): string { return toFen(this.pos); }
  get turn(): Color { return this.pos.turn; }
  /** PGN of the game so far. Headers (Event, White, Result, ...) are written in order. */
  pgn(headers: Record<string, string> = {}): string {
    return writePgn({ headers, startFen: this.startFen, sans: this.history() });
  }
  history(): string[] { return this.plies.map((p) => p.san); }
  /** Moves played so far as UCI strings ("e2e4", "e7e8q"). */
  historyUci(): string[] { return this.plies.map((p) => moveUci(p.move)); }
  /** Every legal move in the position as UCI strings. */
  legalMovesUci(): string[] { return this.legal.map(moveUci); }
  /** Number of half-moves played. */
  get ply(): number { return this.plies.length; }

  pieceAt(sq: Square): Piece | null {
    const p = this.pos.board[sqIndex(sq)];
    return p ? { ...p } : null;
  }

  /** All pieces on the board keyed by square. */
  pieces(): Map<Square, Piece> {
    const out = new Map<Square, Piece>();
    // Same order as before (rank 8 to 1, file a to h), which some callers rely on for stable output.
    for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) {
      const p = this.pos.board[r * 8 + f];
      if (p) out.set(sqName(r * 8 + f), { ...p });
    }
    return out;
  }

  legalTargets(from: Square): Square[] {
    const i = sqIndex(from);
    return [...new Set(this.legal.filter((m) => m.from === i).map((m) => sqName(m.to)))];
  }

  isPromotion(from: Square, to: Square): boolean {
    const a = sqIndex(from), b = sqIndex(to);
    return this.legal.some((m) => m.from === a && m.to === b && !!m.promotion);
  }

  private find(from: Square, to: Square, promotion: PieceType = 'q'): Move | null {
    if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return null;
    const a = sqIndex(from), b = sqIndex(to);
    return this.legal.find((m) => m.from === a && m.to === b && (!m.promotion || m.promotion === promotion)) ?? null;
  }

  /** Returns null when illegal. Never throws. */
  move(from: Square, to: Square, promotion: PieceType = 'q'): MoveResult | null {
    const m = this.find(from, to, promotion);
    if (!m) return null;
    const ply: Ply = { before: this.pos, move: m, san: sanOf(this.pos, m, this.legal), after: makeMove(this.pos, m) };
    this.plies.push(ply);
    this.pos = ply.after;
    this.legalCache = null;
    return toResult(ply);
  }

  /** Apply a UCI move such as "e2e4" or "e7e8q". */
  moveUci(uci: string): MoveResult | null {
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promo = (uci[4] as PieceType | undefined) ?? 'q';
    return this.move(from, to, promo);
  }

  undo(): boolean {
    const last = this.plies.pop();
    if (!last) return false;
    this.pos = last.before;
    this.legalCache = null;
    return true;
  }
  /** SAN of a UCI move in the current position, or null when illegal. */
  sanOf(uci: string): string | null {
    const m = this.find(uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, (uci[4] as PieceType | undefined) ?? 'q');
    return m ? sanOf(this.pos, m, this.legal) : null;
  }
  /** UCI of a SAN move in the current position, or null when illegal. */
  uciOf(san: string): string | null {
    const m = moveFromSan(this.pos, san, this.legal);
    return m ? moveUci(m) : null;
  }
  get inCheck(): boolean { return inCheck(this.pos); }
  reset(fen?: string): void { this.start = parseFen(fen ?? START_FEN); this.pos = this.start; this.plies = []; this.legalCache = null; }

  status(): GameStatus {
    const p = this.pos;
    const check = inCheck(p);
    if (!this.legal.length) return check ? { kind: 'checkmate', winner: p.turn === 'w' ? 'b' : 'w' } : { kind: 'draw', reason: 'stalemate' };
    if (this.repetitions() >= 3) return { kind: 'draw', reason: 'threefold' };
    if (insufficientMaterial(p)) return { kind: 'draw', reason: 'insufficient-material' };
    if (p.halfmove >= 100) return { kind: 'draw', reason: 'fifty-move' };
    return { kind: 'playing', check };
  }

  /** How many times the current position has stood on the board (same side to move, rights and en passant). */
  private repetitions(): number {
    const key = positionKey(this.pos);
    let n = positionKey(this.start) === key ? 1 : 0;
    for (const p of this.plies) if (positionKey(p.after) === key) n++;
    return n;
  }
}

// ------------------------------------------------------------------ FEN & PGN

export interface ParsedPgn {
  headers: Record<string, string>;
  startFen: string;
  /** Moves as UCI. */
  moves: string[];
  sans: string[];
  /** Remaining clock after each ply from [%clk h:mm:ss] comments, in ms (null where missing). */
  clocks: (number | null)[];
  result: string;
}

/** Parse one PGN game (headers, comments, NAGs and variations are tolerated). Throws on illegal moves. */
export function parsePgn(text: string): ParsedPgn {
  const headers: Record<string, string> = {};
  let body = text.trim().replace(/\r\n?/g, '\n');
  // Tag pairs: [Name "value"] with \" and \\ escapes.
  body = body.replace(/^\s*\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm, (_m, k: string, v: string) => {
    headers[k] = v.replace(/\\(["\\])/g, '$1');
    return '';
  });
  const startFen = headers.FEN && headers.SetUp !== '0' ? headers.FEN : START_FEN;
  let pos = parseFen(startFen);
  const moves: string[] = [], sans: string[] = [], clocks: (number | null)[] = [];
  let i = 0, depth = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '{') {
      const end = body.indexOf('}', i);
      const comment = body.slice(i + 1, end < 0 ? n : end);
      if (depth === 0 && clocks.length) { const c = parseClk(comment); if (c != null) clocks[clocks.length - 1] = c; }
      i = end < 0 ? n : end + 1; continue;
    }
    if (ch === ';') { const end = body.indexOf('\n', i); i = end < 0 ? n : end + 1; continue; }
    if (ch === '(') { depth++; i++; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); i++; continue; }
    let j = i;
    while (j < n && !/[\s{}();]/.test(body[j]!)) j++;
    const tok = body.slice(i, j);
    i = j;
    if (depth > 0) continue;
    if (/^\$\d+$/.test(tok) || /^\d+\.+$/.test(tok) || /^[!?]+$/.test(tok)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) break;
    const clean = tok.replace(/^\d+\.+/, '');
    if (!clean) continue;
    const legal = legalMoves(pos);
    const m = moveFromSan(pos, clean, legal);
    if (!m) throw new Error(`Invalid move in PGN: ${clean}`);
    sans.push(sanOf(pos, m, legal));
    moves.push(moveUci(m));
    clocks.push(null);
    pos = makeMove(pos, m);
  }
  return { headers, startFen, moves, sans, clocks, result: headers.Result ?? '*' };
}

export function parseClk(comment: string): number | null {
  const m = /\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/.exec(comment);
  return m ? Math.round(((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000) : null;
}

export function formatClk(ms: number): string {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60;
  return `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

const SEVEN = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'];

/**
 * Standard (FIDE / PGN spec) export: the seven-tag roster in order, then other tags,
 * SAN movetext with optional [%clk] and [%emt] comments, wrapped at 80 columns.
 */
export function writePgn(o: {
  headers: Record<string, string>; startFen?: string; sans: string[];
  clocks?: (number | null | undefined)[]; spent?: (number | null | undefined)[];
}): string {
  const h: Record<string, string> = { Event: '?', Site: '?', Date: '????.??.??', Round: '-', White: '?', Black: '?', Result: '*', ...o.headers };
  if (o.startFen && o.startFen !== START_FEN) { h.SetUp = '1'; h.FEN = o.startFen; }
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const tags = [...SEVEN, ...Object.keys(h).filter((k) => !SEVEN.includes(k))].map((k) => `[${k} "${esc(h[k] ?? '')}"]`);
  const first = parseFen(o.startFen ?? START_FEN);
  let moveNo = first.fullmove;
  let black = first.turn === 'b';
  const tokens: string[] = [];
  o.sans.forEach((san, i) => {
    if (!black) tokens.push(`${moveNo}.`);
    else if (i === 0) tokens.push(`${moveNo}...`);
    tokens.push(san);
    const parts: string[] = [];
    const clk = o.clocks?.[i]; if (clk != null) parts.push(`[%clk ${formatClk(clk)}]`);
    const emt = o.spent?.[i]; if (emt != null) parts.push(`[%emt ${formatClk(emt)}]`);
    if (parts.length) tokens.push(`{ ${parts.join(' ')} }`);
    if (black) moveNo++;
    black = !black;
  });
  tokens.push(h.Result ?? '*');
  const lines: string[] = [];
  let line = '';
  for (const t of tokens) {
    if (line && line.length + 1 + t.length > 80) { lines.push(line); line = t; } else line = line ? `${line} ${t}` : t;
  }
  if (line) lines.push(line);
  return `${tags.join('\n')}\n\n${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------ premoves

/**
 * Squares a piece could reach on a future turn, ignoring what stands in the way
 * (the usual premove rule): the player may queue any geometrically possible move,
 * and it is checked for legality only when it is played.
 */
export function premoveTargets(pieces: Map<Square, Piece>, from: Square): Square[] {
  const p = pieces.get(from);
  if (!p) return [];
  const { file: f, rank: r } = fileRankOf(from);
  const out: Square[] = [];
  const add = (df: number, dr: number) => { const x = f + df, y = r + dr; if (x >= 0 && x < 8 && y >= 0 && y < 8) out.push(squareOf(x, y)); };
  const ray = (df: number, dr: number) => { for (let i = 1; i < 8; i++) add(df * i, dr * i); };
  switch (p.type) {
    case 'p': {
      const dir = p.color === 'w' ? 1 : -1;
      add(0, dir); add(-1, dir); add(1, dir);
      if ((p.color === 'w' && r === 1) || (p.color === 'b' && r === 6)) add(0, 2 * dir);
      break;
    }
    case 'n': for (const [a, b] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const) add(a, b); break;
    case 'b': for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) ray(a, b); break;
    case 'r': for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) ray(a, b); break;
    case 'q': for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) ray(a, b); break;
    case 'k': {
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) add(a, b);
      const home = p.color === 'w' ? 0 : 7;
      if (f === 4 && r === home) {
        const rook = (sq: Square) => { const q = pieces.get(sq); return q?.type === 'r' && q.color === p.color; };
        if (rook(squareOf(7, home))) out.push(squareOf(6, home));
        if (rook(squareOf(0, home))) out.push(squareOf(2, home));
      }
      break;
    }
  }
  return out;
}

/** Win probability (0..1) for the side the score is from, from centipawns (Lichess model). */
export function winChance(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}
