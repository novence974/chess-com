/**
 * Storage behind one interface (doc 6.2). `MemoryStore` serves development and tests; the
 * Postgres/Supabase store implements the same interface over db/schema.sql. Original data
 * (games, moves with timestamps) is stored apart from derived data (ratings history, analyses).
 */
import type { Category, Rating } from '@arab-chess/rating';
import type { GameOver, TimeControl } from '@arab-chess/protocol';

export interface UserRecord {
  id: string;
  name: string;
  createdAt: number;
  /** guest: identified by a signed token only; account: linked to an auth provider (Supabase). */
  kind: 'guest' | 'account';
  /** Supabase auth user id, once the player has an account. */
  authId?: string;
  ratings: Partial<Record<Category, Rating>>;
}

export interface StoredGame {
  id: string;
  white: { id: string; name: string };
  black: { id: string; name: string };
  tc: TimeControl;
  category: Category;
  rated: boolean;
  startFen: string;
  moves: string[];
  /** Per ply: server time of the move and the mover's clock after it. */
  stamps: { at: number; clockMs: number }[];
  startedAt: number;
  endedAt: number;
  over: GameOver;
}

export interface RatingChange { userId: string; gameId: string; category: Category; before: number; after: number; rd: number; at: number }

/**
 * A game from the player's device (vs the computer, over the board, Lichess) kept in their
 * account. The record and its report are the browser's own JSON, stored as is.
 */
export interface ArchiveItem { id: string; endedAt: number; record: unknown; report?: unknown }

/** A mistake-memory card (track 5) kept in the account; `card` is the coach package's JSON. */
export interface CardItem { id: string; box: number; due: number; card: unknown }

/** An account on another site (Lichess, Chess.com) whose ownership the player has proved. */
export interface ExternalAccount { site: 'lichess' | 'chesscom'; username: string; verifiedAt: number }

/** A stored analysis of a server game: derived data, versioned (doc 4.4). */
export interface StoredAnalysis {
  gameId: string;
  analyzerVersion: string;
  engine: { name: string; version: string };
  settings: unknown;
  report: unknown;
  at: number;
}

export interface Store {
  getUser(id: string): Promise<UserRecord | null>;
  saveUser(u: UserRecord): Promise<void>;
  saveGame(g: StoredGame): Promise<void>;
  getGame(id: string): Promise<StoredGame | null>;
  recentGames(userId: string, limit: number): Promise<StoredGame[]>;
  addRatingChange(c: RatingChange): Promise<void>;
  ratingHistory(userId: string, category: Category): Promise<RatingChange[]>;
  leaderboard(category: Category, limit: number): Promise<{ id: string; name: string; rating: number }[]>;
  /** Accounts. */
  getUserByAuth(authId: string): Promise<UserRecord | null>;
  /** Attach an auth identity to a guest (keeps its ratings and games). False if either side is taken. */
  linkAuth(userId: string, authId: string): Promise<boolean>;
  /** Device history kept in the account. Upserts by (player, game id). */
  putArchive(playerId: string, items: ArchiveItem[]): Promise<void>;
  getArchive(playerId: string): Promise<ArchiveItem[]>;
  putCards(playerId: string, cards: CardItem[]): Promise<void>;
  getCards(playerId: string): Promise<CardItem[]>;
  /** Proven ownership of an account elsewhere. False if another player already proved it. Usernames are case-insensitive. */
  addExternal(playerId: string, a: ExternalAccount): Promise<boolean>;
  listExternal(playerId: string): Promise<ExternalAccount[]>;
  /** Server-side analysis (Stockfish worker). */
  saveAnalysis(a: StoredAnalysis): Promise<void>;
  /** The latest analysis of a game, if any. */
  getAnalysis(gameId: string): Promise<StoredAnalysis | null>;
  /** Finished games with no analysis by this analyzer version, newest first. */
  unanalysedGames(analyzerVersion: string, limit: number): Promise<string[]>;
}

export class MemoryStore implements Store {
  private users = new Map<string, UserRecord>();
  private games = new Map<string, StoredGame>();
  private changes: RatingChange[] = [];
  private archive = new Map<string, Map<string, ArchiveItem>>();
  private cards = new Map<string, Map<string, CardItem>>();
  private analyses: StoredAnalysis[] = [];
  private externals: (ExternalAccount & { playerId: string })[] = [];

  async getUser(id: string) { const u = this.users.get(id); return u ? structuredClone(u) : null; }
  async saveUser(u: UserRecord) {
    // As in Postgres: saving never undoes an account link (a stale copy may not know of it).
    const old = this.users.get(u.id), next = structuredClone(u);
    if (old?.authId) { next.authId = old.authId; next.kind = 'account'; }
    this.users.set(u.id, next);
  }
  async saveGame(g: StoredGame) { this.games.set(g.id, structuredClone(g)); }
  async getGame(id: string) { const g = this.games.get(id); return g ? structuredClone(g) : null; }
  async recentGames(userId: string, limit: number) {
    return [...this.games.values()].filter((g) => g.white.id === userId || g.black.id === userId).sort((a, b) => b.endedAt - a.endedAt).slice(0, limit);
  }
  async addRatingChange(c: RatingChange) {
    // Same rule as the Postgres foreign key: a rating change points at a stored game.
    if (!this.games.has(c.gameId)) throw new Error(`rating change for unknown game ${c.gameId}`);
    this.changes.push(c);
  }
  async ratingHistory(userId: string, category: Category) { return this.changes.filter((c) => c.userId === userId && c.category === category); }
  async leaderboard(category: Category, limit: number) {
    return [...this.users.values()]
      .flatMap((u) => { const r = u.ratings[category]; return r && r.rd <= 110 ? [{ id: u.id, name: u.name, rating: Math.round(r.rating) }] : []; })
      .sort((a, b) => b.rating - a.rating).slice(0, limit);
  }
  async getUserByAuth(authId: string) {
    const u = [...this.users.values()].find((x) => x.authId === authId);
    return u ? structuredClone(u) : null;
  }
  async linkAuth(userId: string, authId: string) {
    const u = this.users.get(userId);
    if (!u || u.authId || [...this.users.values()].some((x) => x.authId === authId)) return false;
    u.authId = authId; u.kind = 'account';
    return true;
  }
  private bucket<T>(m: Map<string, Map<string, T>>, id: string) { let b = m.get(id); if (!b) m.set(id, b = new Map()); return b; }
  async putArchive(playerId: string, items: ArchiveItem[]) {
    if (!this.users.has(playerId)) throw new Error('unknown player');
    const b = this.bucket(this.archive, playerId);
    for (const x of items) {
      const old = b.get(x.id), next = structuredClone(x);
      if (next.report === undefined && old?.report !== undefined) next.report = old.report;
      b.set(x.id, next);
    }
  }
  async getArchive(playerId: string) { return [...(this.archive.get(playerId)?.values() ?? [])].map((x) => structuredClone(x)).sort((a, b) => b.endedAt - a.endedAt); }
  async putCards(playerId: string, cards: CardItem[]) {
    if (!this.users.has(playerId)) throw new Error('unknown player');
    const b = this.bucket(this.cards, playerId);
    for (const c of cards) b.set(c.id, structuredClone(c));
  }
  async getCards(playerId: string) { return [...(this.cards.get(playerId)?.values() ?? [])].map((x) => structuredClone(x)).sort((a, b) => a.id.localeCompare(b.id)); }
  async saveAnalysis(a: StoredAnalysis) {
    if (!this.games.has(a.gameId)) throw new Error(`analysis for unknown game ${a.gameId}`);
    this.analyses = this.analyses.filter((x) => !(x.gameId === a.gameId && x.analyzerVersion === a.analyzerVersion && x.engine.version === a.engine.version));
    this.analyses.push(structuredClone(a));
  }
  async getAnalysis(gameId: string) {
    const list = this.analyses.filter((x) => x.gameId === gameId).sort((a, b) => b.at - a.at);
    return list[0] ? structuredClone(list[0]) : null;
  }
  async unanalysedGames(analyzerVersion: string, limit: number) {
    const done = new Set(this.analyses.filter((a) => a.analyzerVersion === analyzerVersion).map((a) => a.gameId));
    return [...this.games.values()].filter((g) => !done.has(g.id) && g.moves.length > 0).sort((a, b) => b.endedAt - a.endedAt).slice(0, limit).map((g) => g.id);
  }
  async addExternal(playerId: string, a: ExternalAccount) {
    if (!this.users.has(playerId)) throw new Error('unknown player');
    const username = a.username.toLowerCase();
    const owner = this.externals.find((x) => x.site === a.site && x.username === username);
    if (owner) return owner.playerId === playerId;
    this.externals.push({ ...a, username, playerId });
    return true;
  }
  async listExternal(playerId: string) {
    return this.externals.filter((x) => x.playerId === playerId).map(({ site, username, verifiedAt }) => ({ site, username, verifiedAt }));
  }
}
