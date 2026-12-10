/**
 * @arab-chess/chess-core
 * The single source of truth for game state. No rendering, no DOM, no network.
 * The same package runs in the browser and (later) on the authoritative server.
 */
import { Chess, DEFAULT_POSITION, validateFen, type Move as ChessJsMove, type Square as ChessJsSquare } from 'chess.js';

export const START_FEN = DEFAULT_POSITION;

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type Square = ChessJsSquare;
export interface Piece { type: PieceType; color: Color }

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

function toResult(m: ChessJsMove): MoveResult {
  const r: MoveResult = {
    from: m.from, to: m.to, san: m.san, uci: m.lan, color: m.color,
    piece: m.piece as PieceType, fenAfter: m.after,
  };
  if (m.captured) {
    r.captured = m.captured as PieceType;
    r.captureSquare = m.isEnPassant() ? (`${m.to[0]}${m.from[1]}` as Square) : m.to;
  }
  if (m.promotion) r.promotion = m.promotion as PieceType;
  if (m.isKingsideCastle() || m.isQueensideCastle()) {
    const rank = m.from[1];
    r.castle = m.isKingsideCastle()
      ? { rookFrom: `h${rank}` as Square, rookTo: `f${rank}` as Square }
      : { rookFrom: `a${rank}` as Square, rookTo: `d${rank}` as Square };
  }
  return r;
}

export class ChessGame {
  private c: Chess;
  /** The position the game started from (standard start unless set up from a FEN). */
  readonly startFen: string;
  constructor(fen?: string) { this.c = fen ? new Chess(fen) : new Chess(); this.startFen = this.c.fen(); }

  get fen(): string { return this.c.fen(); }
  get turn(): Color { return this.c.turn(); }
  /** PGN of the game so far. Headers (Event, White, Result, ...) are written in order. */
  pgn(headers: Record<string, string> = {}): string {
    const c = new Chess();
    c.loadPgn(this.c.pgn());
    if (this.startFen !== START_FEN) { c.setHeader('SetUp', '1'); c.setHeader('FEN', this.startFen); }
    for (const [k, v] of Object.entries(headers)) c.setHeader(k, v);
    return c.pgn();
  }
  history(): string[] { return this.c.history(); }
  /** Moves played so far as UCI strings ("e2e4", "e7e8q"). */
  historyUci(): string[] { return this.c.history({ verbose: true }).map((m) => m.lan); }
  /** Every legal move in the position as UCI strings. */
  legalMovesUci(): string[] { return this.c.moves({ verbose: true }).map((m) => m.lan); }
  /** Number of half-moves played. */
  get ply(): number { return this.c.history().length; }

  pieceAt(sq: Square): Piece | null {
    const p = this.c.get(sq);
    return p ? { type: p.type as PieceType, color: p.color } : null;
  }

  /** All pieces on the board keyed by square. */
  pieces(): Map<Square, Piece> {
    const out = new Map<Square, Piece>();
    for (const row of this.c.board()) for (const p of row) {
      if (p) out.set(p.square, { type: p.type as PieceType, color: p.color });
    }
    return out;
  }

  legalTargets(from: Square): Square[] {
    return [...new Set(this.c.moves({ square: from, verbose: true }).map((m) => m.to))];
  }

  isPromotion(from: Square, to: Square): boolean {
    return this.c.moves({ square: from, verbose: true }).some((m) => m.to === to && !!m.promotion);
  }

  /** Returns null when illegal. Never throws. */
  move(from: Square, to: Square, promotion: PieceType = 'q'): MoveResult | null {
    try {
      const m = this.c.move({ from, to, promotion });
      return toResult(m);
    } catch {
      return null;
    }
  }

  /** Apply a UCI move such as "e2e4" or "e7e8q". */
  moveUci(uci: string): MoveResult | null {
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promo = (uci[4] as PieceType | undefined) ?? 'q';
    return this.move(from, to, promo);
  }

  undo(): boolean { return this.c.undo() !== null; }
  /** SAN of a UCI move in the current position, or null when illegal. */
  sanOf(uci: string): string | null {
    try { const c = new Chess(this.c.fen()); return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' }).san; } catch { return null; }
  }
  /** UCI of a SAN move in the current position, or null when illegal. */
  uciOf(san: string): string | null {
    try { const c = new Chess(this.c.fen()); return c.move(san).lan; } catch { return null; }
  }
  get inCheck(): boolean { return this.c.inCheck(); }
  reset(fen?: string): void { this.c = fen ? new Chess(fen) : new Chess(); }

  status(): GameStatus {
    const c = this.c;
    if (c.isCheckmate()) return { kind: 'checkmate', winner: c.turn() === 'w' ? 'b' : 'w' };
    if (c.isStalemate()) return { kind: 'draw', reason: 'stalemate' };
    if (c.isThreefoldRepetition()) return { kind: 'draw', reason: 'threefold' };
    if (c.isInsufficientMaterial()) return { kind: 'draw', reason: 'insufficient-material' };
    if (c.isDraw()) return { kind: 'draw', reason: 'fifty-move' };
    return { kind: 'playing', check: c.inCheck() };
  }
}

// ------------------------------------------------------------------ FEN & PGN

/** Null when the FEN is valid, otherwise a short reason. */
export function fenError(fen: string): string | null {
  const v = validateFen(fen.trim());
  return v.ok ? null : (v.error ?? 'invalid FEN');
}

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
  const c = new Chess();
  c.loadPgn(text.trim(), { strict: false });
  const headers = c.getHeaders();
  const startFen = headers.FEN && headers.SetUp !== '0' ? headers.FEN : START_FEN;
  const hist = c.history({ verbose: true });
  const comments = new Map(c.getComments().map((x) => [x.fen, x.comment]));
  const clocks = hist.map((m) => parseClk(comments.get(m.after) ?? ''));
  return { headers, startFen, moves: hist.map((m) => m.lan), sans: hist.map((m) => m.san), clocks, result: headers.Result ?? '*' };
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
  const first = o.startFen ? new Chess(o.startFen) : new Chess();
  let moveNo = first.moveNumber();
  let black = first.turn() === 'b';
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
