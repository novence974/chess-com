/**
 * @arab-chess/game-controller
 * One game from setup to result: who plays which side, the moves, take-backs,
 * resignation, the final result, and a save format for resuming after a reload.
 * No rendering and no DOM. Legality always comes from chess-core.
 */
import { ChessGame, writePgn, START_FEN, type Color, type MoveResult, type PieceType, type Square } from '@arab-chess/chess-core';

export type GameMode = 'ai' | 'local' | 'online';

export interface TimeControl {
  id: string;
  name: string;
  category: 'untimed' | 'bullet' | 'blitz' | 'rapid' | 'classical';
  initialMs: number;
  incrementMs: number;
}

const min = 60000;
export const TIME_CONTROLS: readonly TimeControl[] = [
  { id: 'none', name: 'بلا وقت', category: 'untimed', initialMs: 0, incrementMs: 0 },
  { id: '1+0', name: '1+0', category: 'bullet', initialMs: 1 * min, incrementMs: 0 },
  { id: '2+1', name: '2+1', category: 'bullet', initialMs: 2 * min, incrementMs: 1000 },
  { id: '3+2', name: '3+2', category: 'blitz', initialMs: 3 * min, incrementMs: 2000 },
  { id: '5+0', name: '5+0', category: 'blitz', initialMs: 5 * min, incrementMs: 0 },
  { id: '10+0', name: '10+0', category: 'rapid', initialMs: 10 * min, incrementMs: 0 },
  { id: '15+10', name: '15+10', category: 'rapid', initialMs: 15 * min, incrementMs: 10000 },
  { id: '30+20', name: '30+20', category: 'classical', initialMs: 30 * min, incrementMs: 20000 },
  { id: '90+30', name: '90+30', category: 'classical', initialMs: 90 * min, incrementMs: 30000 },
];
export function timeControlById(id: string | undefined): TimeControl {
  const hit = TIME_CONTROLS.find((t) => t.id === id);
  if (hit) return hit;
  // Any "minutes+seconds" control (online games use whatever the server set).
  const m = /^(\d+(?:\.\d+)?)\+(\d+)$/.exec(id ?? '');
  if (m) {
    const initialMs = Math.round(Number(m[1]) * min), incrementMs = Number(m[2]) * 1000;
    const est = initialMs / 1000 + 40 * incrementMs / 1000;
    const category: TimeControl['category'] = est < 180 ? 'bullet' : est < 480 ? 'blitz' : est < 1500 ? 'rapid' : 'classical';
    return { id: id!, name: id!, category, initialMs, incrementMs };
  }
  return TIME_CONTROLS[0]!;
}

export interface ClockState { w: number; b: number; running: Color | null }

/**
 * A chess clock. Time is injected (`now`) so it is testable and, later, the server can own it.
 * No clock runs before White's first move; each completed move adds the increment.
 */
export class ChessClock {
  readonly tc: TimeControl;
  private left: Record<Color, number>;
  private runningSide: Color | null = null;
  private since = 0;
  private paused = false;
  private now: () => number;

  constructor(tc: TimeControl, now: () => number = () => Date.now(), state?: ClockState) {
    this.tc = tc;
    this.now = now;
    this.left = { w: state?.w ?? tc.initialMs, b: state?.b ?? tc.initialMs };
    if (state?.running) { this.runningSide = state.running; this.since = now(); }
  }

  get timed(): boolean { return this.tc.initialMs > 0; }
  get running(): Color | null { return this.paused ? null : this.runningSide; }
  get isPaused(): boolean { return this.paused; }

  timeLeft(c: Color): number | null {
    if (!this.timed) return null;
    const base = this.left[c];
    return this.runningSide === c && !this.paused ? Math.max(0, base - (this.now() - this.since)) : Math.max(0, base);
  }

  /** `color` finished a move (and pressed): bank its time + increment, start the opponent. */
  switchAfterMove(color: Color): void {
    if (!this.timed) return;
    if (this.runningSide === color && !this.paused) this.left[color] = Math.max(0, this.left[color] - (this.now() - this.since));
    this.left[color] += this.tc.incrementMs;
    this.runningSide = color === 'w' ? 'b' : 'w';
    this.since = this.now();
  }

  /** Start `color`'s clock without a move (manual-press mode before the first press). */
  start(color: Color): void {
    if (!this.timed) return;
    this.bank();
    this.runningSide = color; this.since = this.now();
  }

  private bank(): void {
    if (this.runningSide && !this.paused) this.left[this.runningSide] = Math.max(0, this.left[this.runningSide] - (this.now() - this.since));
    this.since = this.now();
  }

  pause(): void { if (this.paused) return; this.bank(); this.paused = true; }
  resume(): void { if (!this.paused) return; this.paused = false; this.since = this.now(); }
  stop(): void { this.bank(); this.runningSide = null; }

  /** The side whose time ran out, if any. */
  flagged(): Color | null {
    const r = this.runningSide;
    return r && this.timed && (this.timeLeft(r) ?? 1) <= 0 ? r : null;
  }

  /** Take back: restore a previous snapshot. */
  set(state: ClockState): void { this.left = { w: state.w, b: state.b }; this.runningSide = state.running; this.since = this.now(); }

  state(): ClockState {
    return { w: this.timeLeft('w') ?? 0, b: this.timeLeft('b') ?? 0, running: this.runningSide };
  }
}

export interface GameSetup {
  mode: GameMode;
  /** The human's side against the computer. Ignored in local play. */
  humanColor: Color;
  /** Computer level (1-based index into the engine's level list). */
  level: number;
  /** Time control id (TIME_CONTROLS). */
  tc?: string;
  /** True OTB: the player presses the clock after each move. */
  manualClock?: boolean;
  /** Start from this position instead of the standard one (drills, analysis "play from here"). */
  fen?: string;
  /** Online games: the external game id (Lichess). */
  onlineId?: string;
}

/** When each ply was played: wall-clock time and the thinking time it took (for referees, anti-cheat, broadcast). */
export interface MoveStamp {
  /** Epoch ms when the move was made. */
  at: number;
  /** Thinking time for this move in ms (since the previous move, or since the game began). */
  spentMs: number;
  /** Mover's remaining clock after the move (timed games). */
  clockMs?: number;
}

export type ResultReason =
  | 'checkmate' | 'resign' | 'stalemate' | 'threefold' | 'fifty-move' | 'insufficient-material' | 'agreement'
  | 'timeout' | 'timeout-vs-insufficient';

export interface GameResult {
  score: '1-0' | '0-1' | '1/2-1/2';
  winner: Color | null;
  reason: ResultReason;
}

export interface SavedGame {
  v: 1;
  setup: GameSetup;
  moves: string[];
  result?: GameResult;
  startedAt: number;
  clock?: ClockState;
  /** Clock state before each ply, for take-backs. */
  clockHistory?: ClockState[];
  /** Whose press the clock is waiting for (manual mode). */
  awaitingPress?: Color | null;
  stamps?: MoveStamp[];
}

export class GameSession {
  readonly game: ChessGame;
  private stampLog: MoveStamp[] = [];
  private now: () => number;
  readonly setup: GameSetup;
  readonly startedAt: number;
  private _result: GameResult | null = null;
  private moveLog: MoveResult[] = [];
  readonly clock: ChessClock;
  private clockHistory: ClockState[] = [];
  /** Manual-press mode: the side that moved but has not pressed its clock yet. */
  awaitingPress: Color | null = null;

  constructor(setup: GameSetup, startedAt = Date.now(), now?: () => number) {
    this.setup = setup; this.startedAt = startedAt;
    this.now = now ?? (() => Date.now());
    this.game = new ChessGame(setup.fen);
    this.clock = new ChessClock(timeControlById(setup.tc), now);
  }

  /** Rebuild a session from its save. Returns null when the save is unreadable or holds an illegal move. */
  static restore(saved: unknown): GameSession | null {
    const s = saved as Partial<SavedGame> | null;
    if (!s || s.v !== 1 || !s.setup || !Array.isArray(s.moves)) return null;
    const { mode, humanColor, level } = s.setup;
    if ((mode !== 'ai' && mode !== 'local') || (humanColor !== 'w' && humanColor !== 'b') || typeof level !== 'number') return null;
    const tc = typeof s.setup.tc === 'string' ? s.setup.tc : 'none';
    const fen = typeof s.setup.fen === 'string' ? s.setup.fen : undefined;
    let g: GameSession;
    try { g = new GameSession({ mode, humanColor, level, tc, manualClock: !!s.setup.manualClock, ...(fen ? { fen } : {}) }, typeof s.startedAt === 'number' ? s.startedAt : Date.now()); } catch { return null; }
    for (const uci of s.moves) if (typeof uci !== 'string' || !g.playUci(uci)) return null;
    if (Array.isArray(s.stamps) && s.stamps.length === g.moveLog.length) g.stampLog = s.stamps.slice();
    if (s.result && !g._result) g._result = s.result;
    if (s.clock && typeof s.clock.w === 'number' && typeof s.clock.b === 'number') {
      g.clock.set(s.clock);
      g.clock.pause(); // resumes when the player is back at the board
    }
    if (Array.isArray(s.clockHistory)) g.clockHistory = s.clockHistory.slice(0, g.moveLog.length);
    g.awaitingPress = s.awaitingPress === 'w' || s.awaitingPress === 'b' ? s.awaitingPress : null;
    if (g._result) g.clock.stop();
    return g;
  }

  get result(): GameResult | null { return this._result; }
  get over(): boolean { return this._result !== null; }
  get turn(): Color { return this.game.turn; }
  get moves(): readonly MoveResult[] { return this.moveLog; }
  get lastMove(): MoveResult | undefined { return this.moveLog[this.moveLog.length - 1]; }
  /** Per-ply timestamps, parallel to `moves`. */
  get stamps(): readonly MoveStamp[] { return this.stampLog; }

  /** Is it the computer's move right now? */
  get computerToMove(): boolean {
    return this.setup.mode === 'ai' && !this.over && this.game.turn !== this.setup.humanColor;
  }

  /** May a person move the pieces of `color` now? */
  humanMayMove(color: Color): boolean {
    if (this.over || color !== this.game.turn) return false;
    return this.setup.mode === 'local' || color === this.setup.humanColor;
  }

  play(from: Square, to: Square, promotion?: PieceType): MoveResult | null {
    if (this.over) return null;
    const r = this.game.move(from, to, promotion);
    if (r) this.afterMove(r);
    return r;
  }

  playUci(uci: string): MoveResult | null {
    if (this.over) return null;
    const r = this.game.moveUci(uci);
    if (r) this.afterMove(r);
    return r;
  }

  private afterMove(r: MoveResult): void {
    this.clockHistory.push(this.clock.state());
    const at = this.now();
    const prev = this.stampLog[this.stampLog.length - 1]?.at ?? this.startedAt;
    this.moveLog.push(r);
    if (this.setup.manualClock && this.clock.timed) {
      this.awaitingPress = r.color;
      // Before anyone has pressed, the mover's clock is not running yet: start it so the press means something.
      if (!this.clock.running && !this.clock.isPaused) this.clock.start(r.color);
    } else this.clock.switchAfterMove(r.color);
    const stamp: MoveStamp = { at, spentMs: Math.max(0, at - prev) };
    const left = this.clock.timeLeft(r.color);
    if (left != null) stamp.clockMs = left;
    this.stampLog.push(stamp);
    const s = this.game.status();
    if (s.kind === 'checkmate') this._result = { score: s.winner === 'w' ? '1-0' : '0-1', winner: s.winner, reason: 'checkmate' };
    else if (s.kind === 'draw') this._result = { score: '1/2-1/2', winner: null, reason: s.reason };
    if (this._result) { this.clock.stop(); this.awaitingPress = null; }
  }

  /** Manual mode: `color` presses the clock. Returns true when that switched the clock. */
  pressClock(color: Color): boolean {
    if (this.over || this.awaitingPress !== color) return false;
    this.awaitingPress = null;
    this.clock.switchAfterMove(color);
    return true;
  }

  /** Call often: ends the game when a flag falls. */
  checkFlag(): GameResult | null {
    if (this.over) return null;
    const f = this.clock.flagged();
    if (!f) return null;
    const winner: Color = f === 'w' ? 'b' : 'w';
    // FIDE 6.9: no win on time if the opponent cannot possibly checkmate.
    if (!this.canMate(winner)) this._result = { score: '1/2-1/2', winner: null, reason: 'timeout-vs-insufficient' };
    else this._result = { score: winner === 'w' ? '1-0' : '0-1', winner, reason: 'timeout' };
    this.clock.stop();
    this.awaitingPress = null;
    return this._result;
  }

  /** Can `color` still mate with any sequence of legal moves (simplified FIDE test)? */
  canMate(color: Color): boolean {
    const mine: string[] = [];
    for (const p of this.game.pieces().values()) if (p.color === color && p.type !== 'k') mine.push(p.type);
    if (mine.length === 0) return false;
    if (mine.length === 1 && (mine[0] === 'n' || mine[0] === 'b')) {
      // A lone minor piece can mate only with the opponent's own pieces blocking the king.
      let theirs = 0;
      for (const p of this.game.pieces().values()) if (p.color !== color && p.type !== 'k') theirs++;
      return theirs > 0;
    }
    return true;
  }

  /**
   * How many half-moves a take-back removes: against the computer it goes back to
   * the human's previous turn (usually two plies); in local play one ply.
   * 0 means nothing can be taken back.
   */
  undoPlies(): number {
    const n = this.moveLog.length;
    if (n === 0 || (this._result && (this._result.reason === 'resign' || this._result.reason === 'agreement' || this._result.reason.startsWith('timeout')))) return 0;
    if (this.setup.mode === 'online') return 0;
    if (this.setup.mode === 'local') return 1;
    // Find the latest ply the human played and remove it with everything after it.
    for (let i = n - 1; i >= 0; i--) if (this.moveLog[i]!.color === this.setup.humanColor) return n - i;
    return 0;
  }

  /** Take back moves. Returns the removed moves, newest first. */
  undo(): MoveResult[] {
    const k = this.undoPlies();
    const out: MoveResult[] = [];
    let clockBefore: ClockState | undefined;
    for (let i = 0; i < k; i++) {
      if (!this.game.undo()) break;
      out.push(this.moveLog.pop()!);
      this.stampLog.pop();
      clockBefore = this.clockHistory.pop() ?? clockBefore;
    }
    if (out.length) {
      this._result = null;
      this.awaitingPress = null;
      // Time spent is not given back in a real game, but a take-back is a friendly game: restore it.
      if (clockBefore) this.clock.set(clockBefore);
    }
    return out;
  }

  resign(color: Color): GameResult | null {
    if (this.over) return null;
    const winner: Color = color === 'w' ? 'b' : 'w';
    this._result = { score: winner === 'w' ? '1-0' : '0-1', winner, reason: 'resign' };
    this.clock.stop();
    this.awaitingPress = null;
    return this._result;
  }

  /** The game ended elsewhere (online server): record its result. */
  finish(r: GameResult): void {
    if (this._result) return;
    this._result = r;
    this.clock.stop();
    this.awaitingPress = null;
  }

  /** Both sides agree to a draw. */
  agreeDraw(): GameResult | null {
    if (this.over) return null;
    this._result = { score: '1/2-1/2', winner: null, reason: 'agreement' };
    this.clock.stop();
    this.awaitingPress = null;
    return this._result;
  }

  save(): SavedGame {
    const out: SavedGame = {
      v: 1, setup: { ...this.setup }, moves: this.game.historyUci(), startedAt: this.startedAt,
      clock: this.clock.state(), clockHistory: this.clockHistory.slice(), awaitingPress: this.awaitingPress, stamps: this.stampLog.slice(),
    };
    if (this._result) out.result = this._result;
    return out;
  }

  /** Standard PGN with the seven-tag roster, clock ([%clk]) and thinking time ([%emt]) per move. */
  pgn(names: { w: string; b: string }, extra: Record<string, string> = {}): string {
    const d = new Date(this.startedAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    const r = this._result;
    const termination = !r ? 'unterminated' : r.reason === 'timeout' || r.reason === 'timeout-vs-insufficient' ? 'time forfeit' : 'normal';
    return writePgn({
      headers: {
        Event: 'Arab Chess', Site: 'arab-chess-game.netlify.app',
        Date: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`, Round: '-',
        White: names.w, Black: names.b, Result: r?.score ?? '*',
        UTCDate: `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`,
        UTCTime: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`,
        TimeControl: this.clock.timed ? `${this.clock.tc.initialMs / 1000}+${this.clock.tc.incrementMs / 1000}` : '-',
        Termination: termination,
        ...extra,
      },
      startFen: this.game.startFen !== START_FEN ? this.game.startFen : undefined,
      sans: this.moveLog.map((m) => m.san),
      clocks: this.clock.timed ? this.stampLog.map((s) => s.clockMs) : undefined,
      spent: this.stampLog.map((s) => s.spentMs),
    });
  }

}
