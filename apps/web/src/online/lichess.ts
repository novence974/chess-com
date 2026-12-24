/**
 * Lichess integration, entirely client-side (static hosting, no backend, no secret):
 * OAuth2 Authorization Code with PKCE (S256) as an unregistered public client, then the
 * Board API over streamed NDJSON. Lichess allows the Board API for rapid, classical and
 * correspondence games; bullet and blitz come with our own servers later.
 *
 * The access token (and the profile paired with it) lives in sessionStorage, so it dies
 * with the tab; a legacy localStorage copy is migrated in and deleted on first read
 * (token-storage.ts). An XSS in this tab could still read it — the full fix is an
 * HttpOnly proxy, later.
 */
import { SESSION_KEYS, clearValue, legacyStore, migrateValue, sessionStore, writeValue, type KeyValue } from '../token-storage.ts';

const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'arab-chess-game';
const SCOPES = ['board:play', 'challenge:read', 'challenge:write'];
const K = { token: SESSION_KEYS.lichessToken, verifier: 'arab-chess:lichess-verifier', state: 'arab-chess:lichess-state', user: SESSION_KEYS.lichessUser };

export interface LichessUser { id: string; username: string; perfs?: Record<string, { rating: number; games: number }>; title?: string }

export interface GameFull {
  type: 'gameFull'; id: string; rated: boolean; speed: string;
  clock: { initial: number; increment: number } | null;
  white: { id?: string; name?: string; rating?: number; title?: string; aiLevel?: number };
  black: { id?: string; name?: string; rating?: number; title?: string; aiLevel?: number };
  initialFen: string; state: GameState;
}
export interface GameState {
  type: 'gameState'; moves: string; wtime: number; btime: number; winc: number; binc: number;
  status: string; winner?: 'white' | 'black'; wdraw?: boolean; bdraw?: boolean; wtakeback?: boolean; btakeback?: boolean;
}
export interface ChatLine { type: 'chatLine'; username: string; text: string; room: string }
export interface OpponentGone { type: 'opponentGone'; gone: boolean; claimWinInSeconds?: number }
export type GameEvent = GameFull | GameState | ChatLine | OpponentGone;

export interface AccountEvent {
  type: 'gameStart' | 'gameFinish' | 'challenge' | 'challengeCanceled' | 'challengeDeclined';
  game?: { gameId: string; fullId?: string; color: 'white' | 'black'; fen?: string; opponent?: { username: string; rating?: number }; speed?: string; isMyTurn?: boolean };
  challenge?: { id: string; challenger?: { name: string; rating?: number }; destUser?: { name: string }; timeControl?: { type: string; show?: string; limit?: number; increment?: number; daysPerTurn?: number }; speed?: string; rated?: boolean; color?: string };
}

export class LichessError extends Error {
  readonly status: number;
  readonly kind: 'auth' | 'rate' | 'network' | 'rejected';
  constructor(message: string, status: number, kind: 'auth' | 'rate' | 'network' | 'rejected') {
    super(message); this.status = status; this.kind = kind;
  }
}

// ------------------------------------------------------------ PKCE

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = ''; for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomString(n = 48): string { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
async function sha256(s: string): Promise<ArrayBuffer> { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); }

function redirectUri(): string {
  const u = new URL(location.href);
  u.search = ''; u.hash = '';
  return u.href;
}

// ------------------------------------------------------------ client

export class LichessClient {
  token: string | null = null;
  user: LichessUser | null = null;
  private eventAbort: AbortController | null = null;
  private readonly kv: KeyValue | null;
  private readonly legacy: KeyValue | null;

  constructor(o: { storage?: KeyValue | null; legacyStorage?: KeyValue | null } = {}) {
    this.kv = o.storage === undefined ? sessionStore() : o.storage;
    this.legacy = o.legacyStorage === undefined ? (o.storage === undefined ? legacyStore() : null) : o.legacyStorage;
    try { this.token = migrateValue(K.token, this.kv, this.legacy); const u = migrateValue(K.user, this.kv, this.legacy); this.user = u ? JSON.parse(u) as LichessUser : null; } catch { /* storage blocked */ }
    // A BOT account is never usable from the public site: drop any stored
    // session for one so nobody can reach or control the bot from here.
    if (this.user?.title === 'BOT') this.dropToken();
  }

  get loggedIn(): boolean { return !!this.token; }

  /** Step 1: send the player to Lichess to approve access. */
  async login(): Promise<void> {
    if (!crypto?.subtle) throw new LichessError('crypto unavailable', 0, 'network');
    const verifier = randomString(64);
    const state = randomString(16);
    sessionStorage.setItem(K.verifier, verifier);
    sessionStorage.setItem(K.state, state);
    const challenge = b64url(await sha256(verifier));
    const q = new URLSearchParams({
      response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirectUri(),
      code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES.join(' '), state,
    });
    location.assign(`${LICHESS}/oauth?${q}`);
  }

  /** Step 2: on return, exchange the code for a token. Returns true when this page load was an OAuth return. */
  async handleRedirect(): Promise<'none' | 'ok' | 'denied' | 'error'> {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return 'none';
    const clean = () => history.replaceState(null, '', redirectUri());
    if (q.get('error')) { clean(); return 'denied'; }
    const verifier = sessionStorage.getItem(K.verifier);
    const state = sessionStorage.getItem(K.state);
    sessionStorage.removeItem(K.verifier); sessionStorage.removeItem(K.state);
    if (!verifier || !state || q.get('state') !== state) { clean(); return 'error'; }
    try {
      const res = await fetch(`${LICHESS}/api/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code')!, code_verifier: verifier, redirect_uri: redirectUri(), client_id: CLIENT_ID }),
      });
      clean();
      if (!res.ok) return 'error';
      const j = await res.json() as { access_token?: string };
      if (!j.access_token) return 'error';
      this.token = j.access_token;
      writeValue(K.token, j.access_token, this.kv, this.legacy);
      await this.fetchAccount();
      return 'ok';
    } catch { clean(); return 'error'; }
  }

  async logout(): Promise<void> {
    const t = this.token;
    this.stopEvents();
    this.token = null; this.user = null;
    clearValue(K.token, this.kv, this.legacy); clearValue(K.user, this.kv, this.legacy);
    if (t) await fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } }).catch(() => undefined);
  }

  private dropToken(): void {
    this.token = null; this.user = null;
    clearValue(K.token, this.kv, this.legacy); clearValue(K.user, this.kv, this.legacy);
  }

  /** Authenticated request with uniform error handling (expired token, rate limit, offline). */
  async api(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.token) throw new LichessError('not logged in', 401, 'auth');
    let res: Response;
    try {
      res = await fetch(`${LICHESS}${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${this.token}` } });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new LichessError('network', 0, 'network');
    }
    if (res.status === 401) { this.dropToken(); throw new LichessError('token expired', 401, 'auth'); }
    if (res.status === 429) throw new LichessError('rate limited', 429, 'rate');
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.clone().json() as { error?: string }; if (j.error) msg = j.error; } catch { /* not json */ }
      throw new LichessError(msg, res.status, 'rejected');
    }
    return res;
  }

  async fetchAccount(): Promise<LichessUser | null> {
    const res = await this.api('/api/account');
    this.user = await res.json() as LichessUser;
    if (this.user.title === 'BOT') { this.dropToken(); return null; }
    writeValue(K.user, JSON.stringify({ id: this.user.id, username: this.user.username, perfs: this.user.perfs, title: this.user.title }), this.kv, this.legacy);
    return this.user;
  }

  /** Read an NDJSON stream line by line until it ends or is aborted. */
  async stream<T>(path: string, onLine: (v: T) => void, signal: AbortSignal, init: RequestInit = {}): Promise<void> {
    const res = await this.api(path, { ...init, signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line) { try { onLine(JSON.parse(line) as T); } catch { /* keep-alive or partial */ } }
      }
    }
  }

  /** Account events (game starts, challenges), with automatic reconnection after a drop. */
  startEvents(onEvent: (e: AccountEvent) => void, onStatus: (s: 'connected' | 'reconnecting' | 'stopped' | 'auth') => void): void {
    if (this.user?.title === 'BOT') { this.dropToken(); onStatus('stopped'); return; }
    this.stopEvents();
    const ac = (this.eventAbort = new AbortController());
    let delay = 1000;
    const run = async () => {
      while (!ac.signal.aborted) {
        try {
          onStatus('connected');
          await this.stream<AccountEvent>('/api/stream/event', (e) => { delay = 1000; onEvent(e); }, ac.signal);
        } catch (e) {
          if (ac.signal.aborted) break;
          if (e instanceof LichessError && e.kind === 'auth') { onStatus('auth'); return; }
          if (e instanceof LichessError && e.kind === 'rate') delay = Math.max(delay, 60000);
        }
        if (ac.signal.aborted) break;
        onStatus('reconnecting');
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 30000);
      }
      onStatus('stopped');
    };
    void run();
  }
  stopEvents(): void { this.eventAbort?.abort(); this.eventAbort = null; }

  /** Stream one game; reconnects on drops until the game ends or `signal` aborts. */
  async streamGame(id: string, onEvent: (e: GameEvent) => void, signal: AbortSignal, onStatus: (s: 'connected' | 'reconnecting') => void): Promise<void> {
    let delay = 800;
    while (!signal.aborted) {
      try {
        onStatus('connected');
        let finished = false;
        await this.stream<GameEvent>(`/api/board/game/stream/${id}`, (e) => {
          delay = 800;
          onEvent(e);
          const st = e.type === 'gameFull' ? e.state.status : e.type === 'gameState' ? e.status : '';
          if (st && st !== 'started' && st !== 'created') finished = true;
        }, signal);
        if (finished) return;
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof LichessError && (e.kind === 'auth' || e.status === 404)) throw e;
      }
      onStatus('reconnecting');
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }

  /**
   * Seek an opponent. Real-time seeks stay open while the request streams; aborting
   * cancels the seek. Correspondence seeks return at once and wait on Lichess.
   */
  async seek(o: { minutes?: number; increment?: number; days?: number; rated: boolean; color: 'random' | 'white' | 'black' }, signal: AbortSignal): Promise<void> {
    const body = new URLSearchParams({ rated: String(o.rated), color: o.color, variant: 'standard' });
    if (o.days) body.set('days', String(o.days)); else { body.set('time', String(o.minutes ?? 10)); body.set('increment', String(o.increment ?? 0)); }
    const res = await this.api('/api/board/seek', { method: 'POST', body, signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    // Keep reading until Lichess closes it (game found) or we abort.
    const reader = res.body?.getReader();
    if (!reader) return;
    try { for (;;) { const { done } = await reader.read(); if (done) break; } } catch { /* aborted */ }
  }

  async challenge(username: string, o: { minutes?: number; increment?: number; days?: number; rated: boolean; color: 'random' | 'white' | 'black' }): Promise<{ id: string; url?: string }> {
    const body = new URLSearchParams({ rated: String(o.rated), color: o.color, variant: 'standard' });
    if (o.days) body.set('days', String(o.days)); else { body.set('clock.limit', String((o.minutes ?? 10) * 60)); body.set('clock.increment', String(o.increment ?? 0)); }
    const res = await this.api(`/api/challenge/${encodeURIComponent(username)}`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const j = await res.json() as { id?: string; challenge?: { id: string; url?: string } };
    return { id: j.challenge?.id ?? j.id ?? '', url: j.challenge?.url };
  }
  async acceptChallenge(id: string): Promise<void> { await this.api(`/api/challenge/${id}/accept`, { method: 'POST' }); }
  async declineChallenge(id: string): Promise<void> { await this.api(`/api/challenge/${id}/decline`, { method: 'POST' }); }
  async cancelChallenge(id: string): Promise<void> { await this.api(`/api/challenge/${id}/cancel`, { method: 'POST' }); }

  async move(gameId: string, uci: string): Promise<void> { await this.api(`/api/board/game/${gameId}/move/${uci}`, { method: 'POST' }); }
  async resign(gameId: string): Promise<void> { await this.api(`/api/board/game/${gameId}/resign`, { method: 'POST' }); }
  async abort(gameId: string): Promise<void> { await this.api(`/api/board/game/${gameId}/abort`, { method: 'POST' }); }
  async draw(gameId: string, yes: boolean): Promise<void> { await this.api(`/api/board/game/${gameId}/draw/${yes ? 'yes' : 'no'}`, { method: 'POST' }); }
  async claimVictory(gameId: string): Promise<void> { await this.api(`/api/board/game/${gameId}/claim-victory`, { method: 'POST' }); }
  async chat(gameId: string, text: string): Promise<void> {
    await this.api(`/api/board/game/${gameId}/chat`, { method: 'POST', body: new URLSearchParams({ room: 'player', text }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  }

  /** Games in progress (to resume after a reload). */
  async ongoing(): Promise<{ gameId: string; color: 'white' | 'black'; opponent?: { username: string }; speed?: string }[]> {
    const res = await this.api('/api/account/playing?nb=10');
    const j = await res.json() as { nowPlaying?: { gameId: string; color: 'white' | 'black'; opponent?: { username: string }; speed?: string }[] };
    return j.nowPlaying ?? [];
  }
}

// ------------------------------------------------------------ public (no login)

export interface DailyPuzzle { id: string; rating: number; themes: string[]; fen: string; moves: string[] }

/** Lichess Daily Puzzle (public endpoint, CORS-enabled). Needs chess logic to rebuild the position. */
export async function fetchDailyPuzzleRaw(): Promise<{ pgn: string; initialPly: number; solution: string[]; id: string; rating: number; themes: string[] }> {
  const res = await fetch(`${LICHESS}/api/puzzle/daily`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new LichessError(`HTTP ${res.status}`, res.status, 'rejected');
  const j = await res.json() as { game: { pgn: string }; puzzle: { id: string; rating: number; themes: string[]; initialPly: number; solution: string[] } };
  return { pgn: j.game.pgn, initialPly: j.puzzle.initialPly, solution: j.puzzle.solution, id: j.puzzle.id, rating: j.puzzle.rating, themes: j.puzzle.themes };
}

export interface ExplorerMove { uci: string; san: string; white: number; draws: number; black: number; averageRating?: number }
/**
 * Opening Explorer statistics. Lichess now requires an account token for the explorer, so
 * this is used only when the player is logged in; otherwise the app uses its offline book.
 */
export async function fetchExplorer(client: LichessClient, fen: string, db: 'masters' | 'lichess'): Promise<{ white: number; draws: number; black: number; moves: ExplorerMove[]; opening?: { eco: string; name: string } } | null> {
  if (!client.token) return null;
  const q = new URLSearchParams({ fen, moves: '8', topGames: '0', recentGames: '0' });
  if (db === 'lichess') { q.set('speeds', 'rapid,classical'); q.set('ratings', '1800,2000,2200,2500'); }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    const res = await fetch(`https://explorer.lichess.ovh/${db}?${q}`, { headers: { Authorization: `Bearer ${client.token}` }, signal: ac.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; } finally { clearTimeout(timer); }
}

/** The stored Lichess token for this tab, migrating/deleting any legacy localStorage copy. */
export function readLichessToken(): string | null {
  return migrateValue(K.token);
}
