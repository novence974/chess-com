/**
 * Import a player's own games from Lichess and Chess.com into the player archive, so the coach
 * (diagnosis → training → proof of improvement) has real history from the first day.
 *
 * Both sources are public, read-only APIs called from the player's browser, one request at a
 * time (Lichess: one request at a time, wait a minute after a 429; Chess.com PubAPI: serial
 * requests are unlimited, parallel ones may be refused). Nothing of either site's design or
 * assets is used: only the moves, the players, the result and the clocks.
 *
 * Imported games enter the archive as "pending"; the player page analyses them like any game.
 * The player's own side is saved under their name on this site, so their profile is one.
 */
import { ChessGame, parsePgn, START_FEN, type Color } from '@arab-chess/chess-core';
import type { GameRecord } from '../profile/archive.ts';

export type Site = 'lichess' | 'chesscom';
export const SITE_AR: Record<Site, string> = { lichess: 'Lichess', chesscom: 'Chess.com' };

/** Where an imported game came from (kept on the record). */
export interface GameSource { site: Site; id: string; url: string; username: string }
export type ImportedRecord = GameRecord & { source: GameSource };

type Score = GameRecord['result']['score'];
type Reason = 'checkmate' | 'resign' | 'stalemate' | 'threefold' | 'fifty-move' | 'insufficient-material' | 'agreement' | 'timeout' | 'timeout-vs-insufficient';

const REASON_AR: Record<Reason | 'other', string> = {
  checkmate: 'كش مات', resign: 'بالاستسلام', stalemate: 'لا نقلة قانونية (Pat)', threefold: 'تعادل بالتكرار',
  'fifty-move': 'قاعدة الخمسين نقلة', 'insufficient-material': 'لا قطع كافية للمات', agreement: 'باتفاق الطرفين',
  timeout: 'انتهى الوقت', 'timeout-vs-insufficient': 'انتهى الوقت، والخصم لا يملك ما يكفي للمات', other: 'انتهت المباراة',
};

const TC_AR: Record<string, string> = { ultraBullet: 'رصاصة فائقة', bullet: 'رصاصة', blitz: 'خاطف', rapid: 'سريع', classical: 'كلاسيكي', daily: 'مراسلة', correspondence: 'مراسلة' };

const norm = (s: string) => s.trim().toLowerCase();

/** Thinking time per ply from the remaining clock after each ply (ms), the start time and the increment. */
export function spentFromClocks(clocks: (number | null)[], initialMs: number, incMs: number): number[] | undefined {
  if (!clocks.length || clocks.some((c) => c == null)) return undefined;
  const last: [number, number] = [initialMs, initialMs];
  return clocks.map((c, i) => {
    const side = i % 2;
    const spent = Math.max(0, last[side]! + incMs - c!);
    last[side] = c!;
    return spent;
  });
}

function build(o: {
  site: Site; id: string; url: string; username: string; myName: string; mySide: Color; opponent: string;
  startFen: string; moves: string[]; sans: string[]; score: Score; reason: Reason | 'other';
  startedAt: number; endedAt: number; tc: string; tcName: string; spentMs?: number[];
}): ImportedRecord {
  const winner: Color | null = o.score === '1-0' ? 'w' : o.score === '0-1' ? 'b' : null;
  const names = o.mySide === 'w' ? { w: o.myName, b: o.opponent } : { w: o.opponent, b: o.myName };
  return {
    id: `${o.site}:${o.id}`, names, humans: [o.mySide], mode: 'online',
    startFen: o.startFen, moves: o.moves, sans: o.sans,
    // The archive's reason type is the game controller's; "other" endings keep a neutral text.
    result: { score: o.score, winner, reason: (o.reason === 'other' ? 'agreement' : o.reason) as never, reasonText: REASON_AR[o.reason] },
    startedAt: o.startedAt, endedAt: o.endedAt, tc: o.tc, tcName: o.tcName,
    ...(o.spentMs ? { spentMs: o.spentMs } : {}),
    status: 'pending',
    source: { site: o.site, id: o.id, url: o.url, username: o.username },
  };
}

// ------------------------------------------------------------------ Lichess

/** One game of the Lichess NDJSON export (only the fields we read). */
export interface LichessGame {
  id: string; variant: string; speed?: string; createdAt: number; lastMoveAt?: number; status: string;
  players: { white: { user?: { name: string; id: string }; aiLevel?: number }; black: { user?: { name: string; id: string }; aiLevel?: number } };
  winner?: 'white' | 'black'; moves?: string; initialFen?: string;
  clock?: { initial: number; increment: number }; clocks?: number[];
}

const LICHESS_REASON: Record<string, Reason | 'other'> = {
  mate: 'checkmate', resign: 'resign', stalemate: 'stalemate', outoftime: 'timeout', timeout: 'timeout', draw: 'agreement',
};

/** A Lichess game as an archive record, or null when it is not a standard game the player played. */
export function fromLichess(g: LichessGame, username: string, myName: string): ImportedRecord | null {
  if (g.variant !== 'standard' && g.variant !== 'fromPosition') return null;
  if (!g.moves || ['aborted', 'noStart', 'created', 'started', 'unknownFinish'].includes(g.status)) return null;
  const me = norm(username);
  const mySide: Color | null = norm(g.players.white.user?.id ?? g.players.white.user?.name ?? '') === me ? 'w'
    : norm(g.players.black.user?.id ?? g.players.black.user?.name ?? '') === me ? 'b' : null;
  if (!mySide) return null;
  const opp = mySide === 'w' ? g.players.black : g.players.white;
  const startFen = g.initialFen && g.initialFen !== 'startpos' ? g.initialFen : START_FEN;
  const game = new ChessGame(startFen);
  const moves: string[] = [], sans: string[] = [];
  for (const san of g.moves.split(' ').filter(Boolean)) {
    const uci = game.uciOf(san);
    if (!uci || !game.moveUci(uci)) return null;
    moves.push(uci); sans.push(san);
  }
  const score: Score = g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2';
  let reason = LICHESS_REASON[g.status] ?? 'other';
  if (g.status === 'draw' || g.status === 'stalemate') {
    const st = game.status();
    if (st.kind === 'draw') reason = st.reason;
  }
  const initialMs = (g.clock?.initial ?? 0) * 1000, incMs = (g.clock?.increment ?? 0) * 1000;
  const spentMs = g.clock && g.clocks?.length === moves.length ? spentFromClocks(g.clocks.map((c) => c * 10), initialMs, incMs) : undefined;
  return build({
    site: 'lichess', id: g.id, url: `https://lichess.org/${g.id}`, username, myName, mySide,
    opponent: opp.user?.name ?? (opp.aiLevel ? `Lichess AI ${opp.aiLevel}` : 'مجهول'),
    startFen, moves, sans, score, reason, startedAt: g.createdAt, endedAt: g.lastMoveAt ?? g.createdAt,
    tc: g.clock ? `${g.clock.initial / 60}+${g.clock.increment}` : 'none',
    tcName: `${TC_AR[g.speed ?? ''] ?? ''}${g.clock ? ` ${g.clock.initial / 60}+${g.clock.increment}` : ''}`.trim(),
    ...(spentMs ? { spentMs } : {}),
  });
}

// ------------------------------------------------------------------ Chess.com

/** One game of a Chess.com monthly archive (only the fields we read). */
export interface ChessComGame {
  url: string; uuid?: string; pgn?: string; time_control: string; time_class?: string; end_time: number; rules: string;
  white: { username: string; result: string }; black: { username: string; result: string };
}

const CHESSCOM_REASON: Record<string, Reason> = {
  checkmated: 'checkmate', resigned: 'resign', timeout: 'timeout', abandoned: 'resign', stalemate: 'stalemate',
  agreed: 'agreement', repetition: 'threefold', insufficient: 'insufficient-material', '50move': 'fifty-move', timevsinsufficient: 'timeout-vs-insufficient',
};

export function fromChessCom(g: ChessComGame, username: string, myName: string): ImportedRecord | null {
  if (g.rules !== 'chess' || !g.pgn) return null;
  const me = norm(username);
  const mySide: Color | null = norm(g.white.username) === me ? 'w' : norm(g.black.username) === me ? 'b' : null;
  if (!mySide) return null;
  let p;
  try { p = parsePgn(g.pgn); } catch { return null; }
  if (!p.moves.length) return null;
  const score: Score = g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '1/2-1/2';
  const loserResult = score === '1-0' ? g.black.result : score === '0-1' ? g.white.result : g.white.result;
  const reason: Reason | 'other' = CHESSCOM_REASON[loserResult] ?? 'other';
  const [base, inc] = g.time_control.includes('/') ? [NaN, NaN] : g.time_control.split('+').map(Number) as [number, number?];
  const daily = !Number.isFinite(base);
  const initialMs = daily ? 0 : base * 1000, incMs = daily ? 0 : (inc ?? 0) * 1000;
  const spentMs = daily ? undefined : spentFromClocks(p.clocks, initialMs, incMs);
  const id = g.uuid ?? g.url.split('/').pop() ?? String(g.end_time);
  const endedAt = g.end_time * 1000;
  const started = p.headers.UTCDate && p.headers.UTCTime ? Date.parse(`${p.headers.UTCDate.replace(/\./g, '-')}T${p.headers.UTCTime}Z`) : NaN;
  return build({
    site: 'chesscom', id, url: g.url, username, myName, mySide, opponent: mySide === 'w' ? g.black.username : g.white.username,
    startFen: p.startFen, moves: p.moves, sans: p.sans, score, reason,
    startedAt: Number.isFinite(started) ? started : endedAt, endedAt,
    tc: daily ? 'none' : `${+(base / 60).toFixed(2)}+${inc ?? 0}`,
    tcName: `${TC_AR[g.time_class ?? ''] ?? ''}${daily ? '' : ` ${+(base / 60).toFixed(2)}+${inc ?? 0}`}`.trim(),
    ...(spentMs ? { spentMs } : {}),
  });
}

// ------------------------------------------------------------------ fetching

export class ImportError extends Error {
  readonly code: 'not-found' | 'rate-limited' | 'network' | 'http';
  constructor(code: ImportError['code'], message: string) { super(message); this.code = code; }
}

export const importErrorText = (e: unknown) => {
  const c = e instanceof ImportError ? e.code : 'network';
  return c === 'not-found' ? 'لم نجد هذا الاسم. تأكد من كتابته كما يظهر في الموقع.'
    : c === 'rate-limited' ? 'الموقع طلب منا التمهل. انتظر دقيقة ثم حاول مرة أخرى.'
    : 'تعذّر الاتصال بالموقع. حاول مرة أخرى.';
};

async function get(http: typeof fetch, url: string, accept: string): Promise<Response> {
  let r: Response;
  try { r = await http(url, { headers: { accept } }); } catch { throw new ImportError('network', url); }
  if (r.status === 404) throw new ImportError('not-found', url);
  if (r.status === 429) throw new ImportError('rate-limited', url);
  if (!r.ok) throw new ImportError('http', `${url} ${r.status}`);
  return r;
}

export interface FetchOptions {
  max: number; myName: string; http?: typeof fetch; onProgress?: (found: number) => void; token?: string | null;
  /** A game that could not be read, or a Chess.com month that failed to load, is skipped (and counted here). */
  onSkip?: (what: 'game' | 'month') => void;
}

/** The player's latest standard games from Lichess (one streamed request). */
export async function fetchLichess(username: string, o: FetchOptions): Promise<ImportedRecord[]> {
  const http = o.http ?? ((...a) => fetch(...a));
  const q = new URLSearchParams({ max: String(o.max * 2), moves: 'true', clocks: 'true', opening: 'false', perfType: 'ultraBullet,bullet,blitz,rapid,classical,correspondence' });
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username.trim())}?${q}`;
  let r: Response;
  try { r = await http(url, { headers: { accept: 'application/x-ndjson', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) } }); } catch { throw new ImportError('network', url); }
  if (r.status === 404) throw new ImportError('not-found', url);
  if (r.status === 429) throw new ImportError('rate-limited', url);
  if (!r.ok) throw new ImportError('http', `${url} ${r.status}`);
  const out: ImportedRecord[] = [];
  for (const line of (await r.text()).split('\n')) {
    if (!line.trim() || out.length >= o.max) continue;
    try { const rec = fromLichess(JSON.parse(line) as LichessGame, username, o.myName); if (rec) { out.push(rec); o.onProgress?.(out.length); } } catch { o.onSkip?.('game'); }
  }
  return out;
}

/**
 * The player's latest standard games from Chess.com, newest month first, one request at a time.
 * Only the archive list must load; a month that fails is skipped and the next one is read, and a
 * game that cannot be read is skipped. Being asked to slow down stops the reading, keeping what
 * was found so far (when nothing was found the error is shown instead).
 */
export async function fetchChessCom(username: string, o: FetchOptions): Promise<ImportedRecord[]> {
  const http = o.http ?? ((...a) => fetch(...a));
  const user = encodeURIComponent(username.trim().toLowerCase());
  const archives = await (await get(http, `https://api.chess.com/pub/player/${user}/games/archives`, 'application/json')).json() as { archives: string[] };
  const out: ImportedRecord[] = [];
  for (const month of [...archives.archives].reverse()) {
    if (out.length >= o.max) break;
    let games: ChessComGame[];
    try {
      const body = await (await get(http, month, 'application/json')).json() as { games?: unknown };
      if (!Array.isArray(body.games)) throw new ImportError('http', `${month} bad body`);
      games = body.games as ChessComGame[];
    } catch (e) {
      if (e instanceof ImportError && e.code === 'rate-limited') { if (out.length) break; throw e; }
      o.onSkip?.('month');
      continue;
    }
    for (const g of [...games].sort((a, b) => (b?.end_time ?? 0) - (a?.end_time ?? 0))) {
      if (out.length >= o.max) break;
      let rec: ImportedRecord | null;
      try { rec = fromChessCom(g, username, o.myName); } catch { o.onSkip?.('game'); continue; }
      if (rec) { out.push(rec); o.onProgress?.(out.length); }
    }
  }
  return out;
}

/** Only the games this device does not have yet (re-importing never resets a reviewed game). */
export function newOnly(found: ImportedRecord[], haveIds: Set<string>): ImportedRecord[] {
  return found.filter((r) => !haveIds.has(r.id));
}
