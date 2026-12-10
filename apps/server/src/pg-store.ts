/**
 * The Store over Postgres (Supabase in production), on the tables of db/schema.sql.
 * Same contract as MemoryStore: store.test.ts runs one suite against both.
 * The game server connects with the service role (bypasses row level security); browsers only
 * ever read through the public policies.
 */
import pg from 'pg';
import type { Category, Rating } from '@arab-chess/rating';
import type { GameOver } from '@arab-chess/protocol';
import type { RatingChange, Store, StoredGame, UserRecord } from './store.ts';

const CATEGORIES: Category[] = ['bullet', 'blitz', 'rapid', 'classical'];
const ms = (d: Date | null | undefined) => (d ? d.getTime() : undefined);
const ts = (n: number | undefined) => (n == null ? null : new Date(n));

export class PostgresStore implements Store {
  private readonly pool: pg.Pool;
  constructor(connectionString: string, opts: { max?: number; ssl?: boolean } = {}) {
    this.pool = new pg.Pool({ connectionString, max: opts.max ?? 10, ...(opts.ssl ? { ssl: { rejectUnauthorized: false } } : {}) });
  }

  close() { return this.pool.end(); }

  async getUser(id: string): Promise<UserRecord | null> {
    const u = await this.pool.query('select id, name, kind, created_at from players where id = $1', [id]);
    const row = u.rows[0];
    if (!row) return null;
    const r = await this.pool.query('select category, rating, rd, vol, games, last_at from ratings where player_id = $1', [id]);
    const ratings: UserRecord['ratings'] = {};
    for (const x of r.rows) {
      const rating: Rating = { rating: x.rating, rd: x.rd, vol: x.vol, games: x.games };
      const last = ms(x.last_at); if (last != null) rating.lastAt = last;
      ratings[x.category as Category] = rating;
    }
    return { id: row.id, name: row.name, kind: row.kind, createdAt: ms(row.created_at)!, ratings };
  }

  async saveUser(u: UserRecord): Promise<void> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query(
        `insert into players (id, name, kind, created_at) values ($1, $2, $3, $4)
         on conflict (id) do update set name = excluded.name, kind = excluded.kind`,
        [u.id, u.name, u.kind, ts(u.createdAt)]);
      for (const cat of CATEGORIES) {
        const r = u.ratings[cat];
        if (!r) continue;
        await c.query(
          `insert into ratings (player_id, category, rating, rd, vol, games, last_at) values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (player_id, category) do update set rating = excluded.rating, rd = excluded.rd, vol = excluded.vol, games = excluded.games, last_at = excluded.last_at`,
          [u.id, cat, r.rating, r.rd, r.vol, r.games, ts(r.lastAt)]);
      }
      await c.query('commit');
    } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  }

  async saveGame(g: StoredGame): Promise<void> {
    await this.pool.query(
      `insert into games (id, white_id, black_id, initial_ms, increment_ms, category, rated, start_fen, moves, move_at_ms, clock_ms, result, reason, started_at, ended_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) on conflict (id) do nothing`,
      [g.id, g.white.id, g.black.id, g.tc.initialMs, g.tc.incrementMs, g.category, g.rated, g.startFen, g.moves,
        g.stamps.map((s) => s.at), g.stamps.map((s) => Math.round(s.clockMs)), g.over.result, g.over.reason, ts(g.startedAt), ts(g.endedAt)]);
  }

  private static readonly GAME_SQL = `
    select g.*, w.name as white_name, b.name as black_name from games g
    join players w on w.id = g.white_id join players b on b.id = g.black_id`;

  private toGame(x: Record<string, any>): StoredGame {
    const over: GameOver = { result: x.result, reason: x.reason };
    return {
      id: x.id, white: { id: x.white_id, name: x.white_name }, black: { id: x.black_id, name: x.black_name },
      tc: { initialMs: x.initial_ms, incrementMs: x.increment_ms }, category: x.category, rated: x.rated, startFen: x.start_fen,
      moves: x.moves, stamps: (x.move_at_ms as string[]).map((at, i) => ({ at: Number(at), clockMs: x.clock_ms[i] })),
      startedAt: ms(x.started_at)!, endedAt: ms(x.ended_at)!, over,
    };
  }

  async getGame(id: string): Promise<StoredGame | null> {
    const r = await this.pool.query(`${PostgresStore.GAME_SQL} where g.id = $1`, [id]);
    return r.rows[0] ? this.toGame(r.rows[0]) : null;
  }

  async recentGames(userId: string, limit: number): Promise<StoredGame[]> {
    const r = await this.pool.query(`${PostgresStore.GAME_SQL} where g.white_id = $1 or g.black_id = $1 order by g.ended_at desc limit $2`, [userId, limit]);
    return r.rows.map((x) => this.toGame(x));
  }

  async addRatingChange(c: RatingChange): Promise<void> {
    await this.pool.query('insert into rating_changes (player_id, game_id, category, before, after, rd, at) values ($1, $2, $3, $4, $5, $6, $7)',
      [c.userId, c.gameId, c.category, c.before, c.after, c.rd, ts(c.at)]);
  }

  async ratingHistory(userId: string, category: Category): Promise<RatingChange[]> {
    const r = await this.pool.query('select * from rating_changes where player_id = $1 and category = $2 order by at, id', [userId, category]);
    return r.rows.map((x) => ({ userId: x.player_id, gameId: x.game_id, category: x.category, before: x.before, after: x.after, rd: x.rd, at: ms(x.at)! }));
  }

  async leaderboard(category: Category, limit: number) {
    const r = await this.pool.query(
      `select p.id, p.name, round(r.rating)::int as rating from ratings r join players p on p.id = r.player_id
       where r.category = $1 and r.rd <= 110 order by r.rating desc limit $2`, [category, limit]);
    return r.rows.map((x) => ({ id: x.id as string, name: x.name as string, rating: x.rating as number }));
  }
}
