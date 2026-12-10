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

export interface Store {
  getUser(id: string): Promise<UserRecord | null>;
  saveUser(u: UserRecord): Promise<void>;
  saveGame(g: StoredGame): Promise<void>;
  getGame(id: string): Promise<StoredGame | null>;
  recentGames(userId: string, limit: number): Promise<StoredGame[]>;
  addRatingChange(c: RatingChange): Promise<void>;
  ratingHistory(userId: string, category: Category): Promise<RatingChange[]>;
  leaderboard(category: Category, limit: number): Promise<{ id: string; name: string; rating: number }[]>;
}

export class MemoryStore implements Store {
  private users = new Map<string, UserRecord>();
  private games = new Map<string, StoredGame>();
  private changes: RatingChange[] = [];

  async getUser(id: string) { const u = this.users.get(id); return u ? structuredClone(u) : null; }
  async saveUser(u: UserRecord) { this.users.set(u.id, structuredClone(u)); }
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
}
