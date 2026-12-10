/**
 * One live game on the server (doc 3.2): the server owns the position, the legality check
 * (game-controller over chess-core, the same code the app runs) and the clocks. Clients only
 * propose moves; a move is accepted only from the side to move, at the expected ply.
 *
 * Abort rule: a game in which a side does not make its first move within ABORT_MS ends
 * without a result and without rating changes.
 */
import { START_FEN } from '@arab-chess/chess-core';
import { GameSession, type GameResult } from '@arab-chess/game-controller';
import type { Clocks, Color, GameOver, PlayerInfo, ServerMessage, TimeControl } from '@arab-chess/protocol';
import { categoryOf, isProvisional, type Category, type Rating } from '@arab-chess/rating';

export const ABORT_MS = 30_000;

export interface Seat { id: string; name: string; rating: Rating }

export interface RoomHooks {
  now(): number;
  /** Send a message to everyone watching or playing this game. */
  broadcast(room: GameRoom, msg: ServerMessage): void;
  /** Called once when the game ends; returns rating changes for rated games. */
  finished(room: GameRoom, over: GameOver): Promise<GameOver>;
}

const tcId = (tc: TimeControl) => `${tc.initialMs / 60000}+${Math.round(tc.incrementMs / 1000)}`;

export class GameRoom {
  readonly id: string;
  readonly tc: TimeControl;
  readonly rated: boolean;
  readonly category: Category;
  readonly createdAt: number;
  white: Seat | null = null;
  black: Seat | null = null;
  session: GameSession | null = null;
  startedAt = 0;
  over: GameOver | null = null;
  drawOfferBy: Color | null = null;
  /** Server time of each accepted move and the mover's clock after it. */
  readonly stamps: { at: number; clockMs: number }[] = [];
  private hooks: RoomHooks;
  private flagTimer: ReturnType<typeof setTimeout> | null = null;
  private abortTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(o: { id: string; tc: TimeControl; rated: boolean; hooks: RoomHooks }) {
    this.id = o.id; this.tc = o.tc; this.rated = o.rated; this.hooks = o.hooks;
    this.category = categoryOf(o.tc.initialMs, o.tc.incrementMs);
    this.createdAt = o.hooks.now();
  }

  get status(): 'waiting' | 'playing' | 'over' { return this.over ? 'over' : this.session ? 'playing' : 'waiting'; }
  get moves(): string[] { return this.session ? this.session.moves.map((m) => m.uci) : []; }

  colorOf(userId: string): Color | null {
    return this.white?.id === userId ? 'w' : this.black?.id === userId ? 'b' : null;
  }

  /** Seat a player; the game starts when both seats are taken. */
  sit(color: Color, seat: Seat): boolean {
    if (this.session || (color === 'w' ? this.white : this.black)) return false;
    if (color === 'w') this.white = seat; else this.black = seat;
    if (this.white && this.black) this.start();
    return true;
  }

  private start(): void {
    const now = this.hooks.now;
    this.session = new GameSession({ mode: 'local', humanColor: 'w', level: 1, tc: tcId(this.tc) }, now(), now);
    this.startedAt = now();
    this.armAbort();
  }

  clocks(): Clocks {
    const c = this.session?.clock;
    return {
      whiteMs: c ? c.timeLeft('w') ?? this.tc.initialMs : this.tc.initialMs,
      blackMs: c ? c.timeLeft('b') ?? this.tc.initialMs : this.tc.initialMs,
      running: c?.running ?? null,
      serverAt: this.hooks.now(),
    };
  }

  info(seat: Seat | null): PlayerInfo | null {
    return seat ? { id: seat.id, name: seat.name, rating: Math.round(seat.rating.rating), provisional: isProvisional(seat.rating) } : null;
  }

  state(forUser: string | null): ServerMessage {
    return {
      t: 'game-state', gameId: this.id, startFen: START_FEN, moves: this.moves,
      white: this.info(this.white), black: this.info(this.black), tc: this.tc, rated: this.rated, clocks: this.clocks(),
      status: this.status, you: forUser ? this.colorOf(forUser) : null, drawOfferBy: this.drawOfferBy,
      ...(this.over ? { over: this.over } : {}),
    };
  }

  /** Validate and play a move. Returns a reason when it is refused. */
  move(userId: string, uci: string, ply: number): string | null {
    const s = this.session;
    if (!s || this.over) return 'not-playing';
    const color = this.colorOf(userId);
    if (!color) return 'not-a-player';
    if (this.checkFlag()) return 'time';
    if (s.turn !== color) return 'not-your-turn';
    if (ply !== s.moves.length) return 'wrong-ply';
    const r = s.playUci(uci);
    if (!r) return 'illegal';
    this.stamps.push({ at: this.hooks.now(), clockMs: s.clock.timeLeft(color) ?? 0 });
    if (this.drawOfferBy && this.drawOfferBy !== color) this.drawOfferBy = null; // a move declines the opponent's offer
    this.hooks.broadcast(this, { t: 'move-ok', gameId: this.id, uci: r.uci, ply, clocks: this.clocks() });
    if (s.result) { void this.end(s.result); return null; }
    if (s.moves.length <= 2) this.armAbort(); else this.clearAbort();
    this.armFlag();
    return null;
  }

  resign(userId: string): boolean {
    const c = this.colorOf(userId);
    if (!c || !this.session || this.over) return false;
    const r = this.session.resign(c);
    if (r) void this.end(r);
    return !!r;
  }

  offerDraw(userId: string): boolean {
    const c = this.colorOf(userId);
    if (!c || !this.session || this.over) return false;
    if (this.drawOfferBy && this.drawOfferBy !== c) return this.acceptDraw(userId);
    this.drawOfferBy = c;
    this.hooks.broadcast(this, { t: 'draw-offered', gameId: this.id, by: c });
    return true;
  }

  acceptDraw(userId: string): boolean {
    const c = this.colorOf(userId);
    if (!c || !this.session || this.over || !this.drawOfferBy || this.drawOfferBy === c) return false;
    const r = this.session.agreeDraw();
    if (r) void this.end(r);
    return !!r;
  }

  declineDraw(userId: string): boolean {
    const c = this.colorOf(userId);
    if (!c || !this.drawOfferBy || this.drawOfferBy === c) return false;
    this.drawOfferBy = null;
    this.hooks.broadcast(this, { t: 'draw-declined', gameId: this.id });
    return true;
  }

  /** Flag fall, checked on every move and by a timer. */
  checkFlag(): boolean {
    if (!this.session || this.over) return false;
    const r = this.session.checkFlag();
    if (r) { void this.end(r); return true; }
    return false;
  }

  private armFlag(): void {
    if (this.flagTimer) clearTimeout(this.flagTimer);
    const c = this.session?.clock;
    const side = c?.running;
    if (!c || !side) return;
    const left = c.timeLeft(side) ?? 0;
    this.flagTimer = setTimeout(() => { this.flagTimer = null; if (!this.checkFlag()) this.armFlag(); }, left + 25);
  }

  private armAbort(): void {
    this.clearAbort();
    this.abortTimer = setTimeout(() => { this.abortTimer = null; void this.end(null); }, ABORT_MS);
  }

  private clearAbort(): void { if (this.abortTimer) { clearTimeout(this.abortTimer); this.abortTimer = null; } }

  private async end(r: GameResult | null): Promise<void> {
    if (this.over) return;
    this.clearAbort();
    if (this.flagTimer) { clearTimeout(this.flagTimer); this.flagTimer = null; }
    this.session?.clock.stop();
    const base: GameOver = r ? { result: r.score, reason: r.reason } : { result: '*', reason: 'aborted' };
    this.over = base;
    this.drawOfferBy = null;
    const final = await this.hooks.finished(this, base).catch(() => base);
    this.over = final;
    this.hooks.broadcast(this, { t: 'game-over', gameId: this.id, ...final });
  }

  dispose(): void { this.clearAbort(); if (this.flagTimer) clearTimeout(this.flagTimer); }
}
