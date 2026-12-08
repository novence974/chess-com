/**
 * @arab-chess/protocol
 * Wire messages between client and the (future) authoritative game server.
 * Designed in phase 0 so the client never depends on transport details.
 * Runtime validation (zod) is added when the server is built.
 */
export const PROTOCOL_VERSION = 1;

export type TimeControl = { initialMs: number; incrementMs: number; delayMs?: number };

export type ClientMessage =
  | { t: 'hello'; v: typeof PROTOCOL_VERSION; token?: string }
  | { t: 'join'; gameId: string }
  | { t: 'move'; gameId: string; uci: string; ply: number; premove?: boolean }
  | { t: 'clock-press'; gameId: string; ply: number }
  | { t: 'resign'; gameId: string }
  | { t: 'draw-offer'; gameId: string }
  | { t: 'ping'; at: number };

export type ServerMessage =
  | { t: 'welcome'; v: typeof PROTOCOL_VERSION; userId: string }
  | { t: 'game-state'; gameId: string; fen: string; moves: string[]; white: string; black: string; tc: TimeControl; clocks: Clocks }
  | { t: 'move-ok'; gameId: string; uci: string; ply: number; clocks: Clocks }
  | { t: 'move-rejected'; gameId: string; ply: number; reason: string }
  | { t: 'game-over'; gameId: string; result: '1-0' | '0-1' | '1/2-1/2'; reason: string }
  | { t: 'pong'; at: number; serverAt: number };

/** Server-authoritative clocks: remaining ms at `serverAt`, and whose clock runs. */
export type Clocks = { whiteMs: number; blackMs: number; running: 'w' | 'b' | null; serverAt: number };
