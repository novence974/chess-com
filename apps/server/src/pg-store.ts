/**
 * The Store over Postgres (Supabase in production), on the tables of db/schema.sql.
 * Same contract as MemoryStore: store.test.ts runs one suite against both.
 * The game server connects with the service role (bypasses row level security); browsers only
 * ever read through the public policies.
 */
import pg from 'pg';
import type { Category, Rating } from '@arab-chess/rating';
import type { GameOver } from '@arab-chess/protocol';
import type { ArchiveItem, CardItem, ExternalAccount, RatingChange, Store, StoredAnalysis, StoredGame, UserRecord } from './store.ts';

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
    const u = await this.pool.query('select id, name, kind, auth_id, created_at from players where id = $1', [id]);
    return this.toUser(u.rows[0]);
  }

  async getUserByAuth(authId: string): Promise<UserRecord | null> {
    const u = await this.pool.query('select id, name, kind, auth_id, created_at from players where auth_id = $1', [authId]);
    return this.toUser(u.rows[0]);
  }

  private async toUser(row: Record<string, any> | undefined): Promise<UserRecord | null> {
    if (!row) return null;
    const id = row.id as string;
    const r = await this.pool.query('select category, rating, rd, vol, games, last_at from ratings where player_id = $1', [id]);
    const ratings: UserRecord['ratings'] = {};
    for (const x of r.rows) {
      const rating: Rating = { rating: x.rating, rd: x.rd, vol: x.vol, games: x.games };
      const last = ms(x.last_at); if (last != null) rating.lastAt = last;
      ratings[x.category as Category] = rating;
    }
    return { id, name: row.name, kind: row.kind, ...(row.auth_id ? { authId: row.auth_id as string } : {}), createdAt: ms(row.created_at)!, ratings };
  }

  async saveUser(u: UserRecord): Promise<void> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query(
        `insert into players (id, name, kind, created_at) values ($1, $2, $3, $4)
         on conflict (id) do update set name = excluded.name,
           kind = case when players.auth_id is null then excluded.kind else 'account' end`,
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

  async linkAuth(userId: string, authId: string): Promise<boolean> {
    try {
      const r = await this.pool.query(`update players set auth_id = $2, kind = 'account' where id = $1 and auth_id is null`, [userId, authId]);
      return r.rowCount === 1;
    } catch { return false; } // auth id already linked to another player (unique) or unknown
  }

  async putArchive(playerId: string, items: ArchiveItem[]): Promise<void> {
    for (const x of items) {
      await this.pool.query(
        `insert into archive (player_id, game_id, ended_at, record, report) values ($1, $2, $3, $4, $5)
         on conflict (player_id, game_id) do update set ended_at = excluded.ended_at, record = excluded.record,
           report = coalesce(excluded.report, archive.report), updated_at = now()`,
        [playerId, x.id, ts(x.endedAt), JSON.stringify(x.record), x.report === undefined ? null : JSON.stringify(x.report)]);
    }
  }

  async getArchive(playerId: string): Promise<ArchiveItem[]> {
    const r = await this.pool.query('select game_id, ended_at, record, report from archive where player_id = $1 order by ended_at desc', [playerId]);
    return r.rows.map((x) => ({ id: x.game_id, endedAt: ms(x.ended_at)!, record: x.record, ...(x.report != null ? { report: x.report } : {}) }));
  }

  async putCards(playerId: string, cards: CardItem[]): Promise<void> {
    for (const c of cards) {
      await this.pool.query(
        `insert into mistake_cards (player_id, id, card, box, due_at) values ($1, $2, $3, $4, $5)
         on conflict (player_id, id) do update set card = excluded.card, box = excluded.box, due_at = excluded.due_at`,
        [playerId, c.id, JSON.stringify(c.card), c.box, ts(c.due)]);
    }
  }

  async getCards(playerId: string): Promise<CardItem[]> {
    const r = await this.pool.query('select id, card, box, due_at from mistake_cards where player_id = $1 order by id', [playerId]);
    return r.rows.map((x) => ({ id: x.id, box: x.box, due: ms(x.due_at)!, card: x.card }));
  }

  async saveAnalysis(a: StoredAnalysis): Promise<void> {
    await this.pool.query(
      `insert into analyses (game_id, analyzer_version, engine_name, engine_version, settings, report, created_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (game_id, analyzer_version, engine_version) do update set settings = excluded.settings, report = excluded.report, created_at = excluded.created_at`,
      [a.gameId, a.analyzerVersion, a.engine.name, a.engine.version, JSON.stringify(a.settings), JSON.stringify(a.report), ts(a.at)]);
  }

  async getAnalysis(gameId: string): Promise<StoredAnalysis | null> {
    const r = await this.pool.query('select * from analyses where game_id = $1 order by created_at desc limit 1', [gameId]);
    const x = r.rows[0];
    return x ? { gameId: x.game_id, analyzerVersion: x.analyzer_version, engine: { name: x.engine_name, version: x.engine_version }, settings: x.settings, report: x.report, at: ms(x.created_at)! } : null;
  }

  async unanalysedGames(analyzerVersion: string, limit: number): Promise<string[]> {
    const r = await this.pool.query(
      `select g.id from games g where cardinality(g.moves) > 0
         and not exists (select 1 from analyses a where a.game_id = g.id and a.analyzer_version = $1)
       order by g.ended_at desc limit $2`, [analyzerVersion, limit]);
    return r.rows.map((x) => x.id as string);
  }

  async addExternal(playerId: string, a: ExternalAccount): Promise<boolean> {
    const username = a.username.toLowerCase();
    await this.pool.query(
      `insert into external_accounts (player_id, site, username, verified_at) values ($1, $2, $3, $4) on conflict (site, username) do nothing`,
      [playerId, a.site, username, ts(a.verifiedAt)]);
    const r = await this.pool.query('select player_id from external_accounts where site = $1 and username = $2', [a.site, username]);
    return r.rows[0]?.player_id === playerId;
  }

  async listExternal(playerId: string): Promise<ExternalAccount[]> {
    const r = await this.pool.query('select site, username, verified_at from external_accounts where player_id = $1 order by site, username', [playerId]);
    return r.rows.map((x) => ({ site: x.site, username: x.username, verifiedAt: ms(x.verified_at)! }));
  }
}
