/**
 * @arab-chess/chess-core
 * The single source of truth for game state. No rendering, no DOM, no network.
 * The same package runs in the browser and (later) on the authoritative server.
 */
import { Chess, type Move as ChessJsMove, type Square as ChessJsSquare } from 'chess.js';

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
  constructor(fen?: string) { this.c = fen ? new Chess(fen) : new Chess(); }

  get fen(): string { return this.c.fen(); }
  get turn(): Color { return this.c.turn(); }
  /** PGN of the game so far. Headers (Event, White, Result, ...) are written in order. */
  pgn(headers: Record<string, string> = {}): string {
    const c = new Chess();
    c.loadPgn(this.c.pgn());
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
