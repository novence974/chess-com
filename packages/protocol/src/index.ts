/**
 * @arab-chess/protocol
 * Wire messages between the client and the authoritative game server (track 6.4, internal
 * contracts). Every message coming from a client is validated here before the server acts on
 * it: unknown fields are dropped, wrong types are rejected.
 */
export const PROTOCOL_VERSION = 2;

export type Color = 'w' | 'b';
export type TimeControl = { initialMs: number; incrementMs: number };
export type Category = 'bullet' | 'blitz' | 'rapid' | 'classical';

export interface PlayerInfo { id: string; name: string; rating: number; provisional: boolean }

export type ClientMessage =
  /** token: our guest token. auth: a Supabase Auth access token (signed-in player). */
  | { t: 'hello'; v: number; token?: string; name?: string; auth?: string }
  | { t: 'seek'; tc: TimeControl; rated: boolean }
  | { t: 'cancel-seek' }
  | { t: 'create-invite'; tc: TimeControl; color: Color | 'random' }
  | { t: 'join'; gameId: string }
  | { t: 'move'; gameId: string; uci: string; ply: number }
  | { t: 'resign'; gameId: string }
  | { t: 'draw-offer'; gameId: string }
  | { t: 'draw-accept'; gameId: string }
  | { t: 'draw-decline'; gameId: string }
  | { t: 'ping'; at: number };

export type GameStatus = 'waiting' | 'playing' | 'over';
export type ResultReason =
  | 'checkmate' | 'resign' | 'stalemate' | 'threefold' | 'fifty-move' | 'insufficient-material' | 'agreement'
  | 'timeout' | 'timeout-vs-insufficient' | 'aborted';

export interface GameOver {
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  reason: ResultReason;
  /** Rating changes for rated games. */
  ratings?: { w: { before: number; after: number }; b: { before: number; after: number } };
}

export type ServerMessage =
  /** account: the player is signed in (their guest history, if any, now belongs to the account). */
  | { t: 'welcome'; v: number; userId: string; token: string; name: string; ratings: Partial<Record<Category, { rating: number; provisional: boolean }>>; account?: boolean }
  | { t: 'seeking'; tc: TimeControl; rated: boolean }
  | { t: 'invite'; gameId: string }
  | { t: 'game-state'; gameId: string; startFen: string; moves: string[]; white: PlayerInfo | null; black: PlayerInfo | null; tc: TimeControl; rated: boolean; clocks: Clocks; status: GameStatus; you: Color | null; over?: GameOver; drawOfferBy?: Color | null }
  | { t: 'move-ok'; gameId: string; uci: string; ply: number; clocks: Clocks }
  | { t: 'move-rejected'; gameId: string; ply: number; reason: string }
  | { t: 'draw-offered'; gameId: string; by: Color }
  | { t: 'draw-declined'; gameId: string }
  | { t: 'game-over'; gameId: string } & GameOver
  | { t: 'error'; code: string; message: string }
  | { t: 'pong'; at: number; serverAt: number };

/** Server-authoritative clocks: remaining ms at `serverAt`, and whose clock runs. */
export type Clocks = { whiteMs: number; blackMs: number; running: Color | null; serverAt: number };

// ------------------------------------------------------------------ validation

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const int = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const ID = /^[A-Za-z0-9_-]{4,40}$/;

/** Accepted time controls: 30 s to 3 h, increment up to 3 minutes. */
export function validTimeControl(x: unknown): TimeControl | null {
  if (!isObj(x) || !int(x.initialMs, 30_000, 10_800_000) || !int(x.incrementMs, 0, 180_000)) return null;
  return { initialMs: x.initialMs, incrementMs: x.incrementMs };
}

/** Parse one client message (JSON text or object). Returns null for anything malformed. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  let m: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > 4096) return null;
    try { m = JSON.parse(raw); } catch { return null; }
  }
  if (!isObj(m) || typeof m.t !== 'string') return null;
  const gid = () => (typeof m.gameId === 'string' && ID.test(m.gameId) ? m.gameId : null);
  switch (m.t) {
    case 'hello':
      if (!int(m.v, 1, 1000)) return null;
      return { t: 'hello', v: m.v, ...(str(m.token, 512) ? { token: m.token } : {}), ...(str(m.name, 40) ? { name: m.name.trim() } : {}), ...(str(m.auth, 4096) ? { auth: m.auth } : {}) };
    case 'seek': {
      const tc = validTimeControl(m.tc);
      return tc ? { t: 'seek', tc, rated: m.rated !== false } : null;
    }
    case 'cancel-seek': return { t: 'cancel-seek' };
    case 'create-invite': {
      const tc = validTimeControl(m.tc);
      const color = m.color === 'w' || m.color === 'b' ? m.color : 'random';
      return tc ? { t: 'create-invite', tc, color } : null;
    }
    case 'join': case 'resign': case 'draw-offer': case 'draw-accept': case 'draw-decline': {
      const gameId = gid();
      return gameId ? { t: m.t, gameId } : null;
    }
    case 'move': {
      const gameId = gid();
      if (!gameId || typeof m.uci !== 'string' || !UCI.test(m.uci) || !int(m.ply, 0, 2000)) return null;
      return { t: 'move', gameId, uci: m.uci, ply: m.ply };
    }
    case 'ping': return typeof m.at === 'number' && Number.isFinite(m.at) ? { t: 'ping', at: m.at } : null;
    default: return null;
  }
}
