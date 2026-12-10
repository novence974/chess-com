/**
 * One contract, two stores: MemoryStore always, PostgresStore against a real Postgres when one is
 * available (DATABASE_URL_TEST, or a throwaway local cluster started from the installed binaries).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore, type Store, type StoredGame } from './store.ts';
import { PostgresStore } from './pg-store.ts';
import { migrate } from './migrate.ts';

async function contract(store: Store, addAuthUser: (id: string) => Promise<void> = async () => undefined) {
  const at = Date.UTC(2026, 11, 10, 12);
  await store.saveUser({ id: 'u-white', name: 'خليل', createdAt: at, kind: 'guest', ratings: {} });
  await store.saveUser({ id: 'u-black', name: 'سارة', createdAt: at, kind: 'guest', ratings: { blitz: { rating: 1500, rd: 350, vol: 0.06, games: 0 } } });
  const u = await store.getUser('u-black');
  assert.equal(u?.name, 'سارة');
  assert.equal(u?.ratings.blitz?.rating, 1500);
  assert.equal(await store.getUser('nobody'), null);

  const g: StoredGame = {
    id: 'game01', white: { id: 'u-white', name: 'خليل' }, black: { id: 'u-black', name: 'سارة' },
    tc: { initialMs: 180000, incrementMs: 2000 }, category: 'blitz', rated: true,
    startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'],
    stamps: [{ at: at + 1000, clockMs: 181000 }, { at: at + 2000, clockMs: 180500 }, { at: at + 3000, clockMs: 180000 }, { at: at + 4000, clockMs: 179000 }],
    startedAt: at, endedAt: at + 4000, over: { result: '0-1', reason: 'checkmate' },
  };
  await store.saveGame(g);
  assert.deepEqual(await store.getGame('game01'), g);
  assert.deepEqual((await store.recentGames('u-black', 5)).map((x) => x.id), ['game01']);

  // Ratings move after the game; an established player appears on the leaderboard.
  await store.saveUser({ id: 'u-black', name: 'سارة', createdAt: at, kind: 'guest', ratings: { blitz: { rating: 1612.4, rd: 90, vol: 0.06, games: 20, lastAt: at + 4000 } } });
  await store.saveUser({ id: 'u-white', name: 'خليل', createdAt: at, kind: 'guest', ratings: { blitz: { rating: 1450, rd: 200, vol: 0.06, games: 1, lastAt: at + 4000 } } });
  await store.addRatingChange({ userId: 'u-black', gameId: 'game01', category: 'blitz', before: 1500, after: 1612.4, rd: 90, at: at + 4000 });
  assert.equal((await store.getUser('u-black'))?.ratings.blitz?.lastAt, at + 4000);
  assert.deepEqual(await store.leaderboard('blitz', 10), [{ id: 'u-black', name: 'سارة', rating: 1612 }]);
  const h = await store.ratingHistory('u-black', 'blitz');
  assert.equal(h.length, 1); assert.equal(h[0]!.after, 1612.4);

  // Accounts: a guest claimed by an auth identity keeps its id, ratings and games.
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  await addAuthUser(A); await addAuthUser(B);
  assert.equal(await store.getUserByAuth(A), null);
  assert.equal(await store.linkAuth('u-black', A), true);
  const claimed = await store.getUserByAuth(A);
  assert.equal(claimed?.id, 'u-black'); assert.equal(claimed?.kind, 'account'); assert.equal(claimed?.authId, A);
  assert.equal(claimed?.ratings.blitz?.rating, 1612.4);
  assert.equal(await store.linkAuth('u-black', B), false, 'a player links once');
  assert.equal(await store.linkAuth('u-white', A), false, 'an identity links to one player');
  // A stale copy saved later (e.g. after a game) does not undo the link.
  await store.saveUser({ id: 'u-black', name: 'سارة', createdAt: at, kind: 'guest', ratings: {} });
  assert.equal((await store.getUser('u-black'))?.kind, 'account');
  assert.equal((await store.getUserByAuth(A))?.id, 'u-black');

  // Device archive and mistake cards in the account.
  const rec = { id: 'local1', names: { w: 'سارة', b: 'محرك العرب · 3' }, moves: ['e2e4'] };
  await store.putArchive('u-black', [{ id: 'local1', endedAt: at + 10, record: rec }, { id: 'local2', endedAt: at + 20, record: { id: 'local2' }, report: { gameId: 'local2' } }]);
  await store.putArchive('u-black', [{ id: 'local1', endedAt: at + 10, record: rec, report: { gameId: 'local1', moves: [] } }]);
  await store.putArchive('u-black', [{ id: 'local2', endedAt: at + 20, record: { id: 'local2', v: 2 } }]);
  const arch = await store.getArchive('u-black');
  assert.deepEqual(arch.map((x) => x.id), ['local2', 'local1']);
  assert.deepEqual(arch[1]!.report, { gameId: 'local1', moves: [] });
  assert.deepEqual(arch[0]!.record, { id: 'local2', v: 2 });
  assert.deepEqual(arch[0]!.report, { gameId: 'local2' }, 'a record update without a report keeps the report');
  assert.deepEqual(await store.getArchive('u-white'), []);
  await store.putCards('u-black', [{ id: 'local1:3', box: 2, due: at + 86400000, card: { id: 'local1:3', fen: 'x' } }]);
  await store.putCards('u-black', [{ id: 'local1:3', box: 3, due: at + 2 * 86400000, card: { id: 'local1:3', fen: 'x', box: 3 } }]);
  assert.deepEqual(await store.getCards('u-black'), [{ id: 'local1:3', box: 3, due: at + 2 * 86400000, card: { id: 'local1:3', fen: 'x', box: 3 } }]);

  // External accounts: proven once, owned by one player, case-insensitive.
  assert.equal(await store.addExternal('u-black', { site: 'lichess', username: 'SaraK', verifiedAt: at }), true);
  assert.equal(await store.addExternal('u-black', { site: 'lichess', username: 'sarak', verifiedAt: at + 1 }), true, 'proving again is fine');
  assert.equal(await store.addExternal('u-white', { site: 'lichess', username: 'SARAK', verifiedAt: at }), false, 'another player cannot take it');
  assert.equal(await store.addExternal('u-white', { site: 'chesscom', username: 'sarak', verifiedAt: at }), true, 'same name on another site is another account');
  assert.deepEqual(await store.listExternal('u-black'), [{ site: 'lichess', username: 'sarak', verifiedAt: at }]);

  // Server analyses: versioned, latest first, and the queue of games still to analyse.
  assert.deepEqual(await store.unanalysedGames('2.0.0', 10), ['game01']);
  await store.saveAnalysis({ gameId: 'game01', analyzerVersion: '2.0.0', engine: { name: 'Stockfish', version: '19' }, settings: { movetimeMs: 100 }, report: { gameId: 'game01' }, at: at + 5000 });
  assert.deepEqual(await store.unanalysedGames('2.0.0', 10), []);
  assert.deepEqual(await store.unanalysedGames('2.1.0', 10), ['game01']);
  const an = await store.getAnalysis('game01');
  assert.equal(an?.engine.version, '19'); assert.deepEqual(an?.report, { gameId: 'game01' }); assert.equal(an?.at, at + 5000);
  assert.equal(await store.getAnalysis('nope'), null);
}

test('MemoryStore honours the store contract', async () => { await contract(new MemoryStore()); });

/** Start a throwaway Postgres from the installed binaries; null when there are none. */
function localPostgres(): { url: string; stop: () => void } | null {
  const root = '/usr/lib/postgresql';
  if (!existsSync(root)) return null;
  const ver = readdirSync(root).sort().pop();
  if (!ver) return null;
  const bin = join(root, ver, 'bin');
  const dir = mkdtempSync(join(tmpdir(), 'arab-pg-'));
  chmodSync(dir, 0o777);
  // Postgres refuses to run as root; use the postgres account then.
  const asUser = (cmd: string, args: string[]) => (process.getuid?.() === 0 ? ['runuser', ['-u', 'postgres', '--', cmd, ...args]] as const : [cmd, args] as const);
  const data = join(dir, 'data');
  const [c1, a1] = asUser(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-sync']);
  execFileSync(c1, a1, { stdio: 'ignore' });
  const port = 55000 + Math.floor(Math.random() * 1000);
  const [c2, a2] = asUser(join(bin, 'postgres'), ['-D', data, '-p', String(port), '-k', dir, '-c', 'listen_addresses=localhost', '-c', 'fsync=off']);
  const proc: ChildProcess = spawn(c2, a2, { stdio: 'ignore' });
  return { url: `postgres://postgres@localhost:${port}/postgres`, stop: () => { proc.kill(); setTimeout(() => rmSync(dir, { recursive: true, force: true }), 500).unref(); } };
}

const pgUrlFromEnv = process.env.DATABASE_URL_TEST;
const local = pgUrlFromEnv ? null : (() => { try { return localPostgres(); } catch { return null; } })();
const pgUrl = pgUrlFromEnv ?? local?.url;
after(() => local?.stop());

test('PostgresStore honours the store contract on a real Postgres', { skip: pgUrl ? false : 'no Postgres available' }, async () => {
  // Wait for the server to accept connections.
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { await migrate(pgUrl!); ready = true; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  assert.ok(ready, 'Postgres did not start');
  await migrate(pgUrl!); // idempotent: running it twice is fine
  const store = new PostgresStore(pgUrl!);
  const pgc = new (await import('pg')).default.Client({ connectionString: pgUrl! });
  await pgc.connect();
  // Supabase creates auth.users rows on sign-up; the local stand-in needs them by hand.
  const addAuthUser = async (id: string) => { await pgc.query('insert into auth.users (id) values ($1) on conflict do nothing', [id]); };
  try { await contract(store, addAuthUser); } finally { await pgc.end(); await store.close(); }
});
