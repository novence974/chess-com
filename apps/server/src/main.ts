/**
 * Entry point. Configuration from the environment:
 *   PORT            default 8787
 *   ARAB_SECRET     HMAC secret for player tokens (required when NODE_ENV=production)
 *   ALLOWED_ORIGINS comma-separated browser origins allowed to connect (production)
 *   DATABASE_URL    Postgres (Supabase) connection string; without it, storage is in memory
 *   DATABASE_SSL    "1" to connect over TLS (Supabase)
 *   SUPABASE_URL         project URL; enables sign-in (tokens checked against the project's keys)
 *   SUPABASE_JWT_SECRET  legacy HS256 secret, only for projects without asymmetric signing keys
 *   STOCKFISH_PATH       UCI engine executable; enables post-game analysis on the server
 *   ANALYSIS_MOVETIME_MS time per position (default 300)
 *   STOCKFISH_THREADS    engine threads (default 1)    STOCKFISH_HASH_MB  hash size (default 64)
 */
import { randomBytes } from 'node:crypto';
import { startServer } from './server.ts';
import { MemoryStore, type Store } from './store.ts';
import { PostgresStore } from './pg-store.ts';
import { SupabaseVerifier } from './supabase-auth.ts';
import { UciProcessEngine } from './uci-process.ts';
import { AnalysisQueue } from './analysis-queue.ts';
import { engineEvaluator } from '@arab-chess/analysis';

const prod = process.env.NODE_ENV === 'production';
const secret = process.env.ARAB_SECRET ?? (prod ? '' : randomBytes(32).toString('hex'));
if (!secret) { console.error('ARAB_SECRET is required in production'); process.exit(1); }

const store: Store = process.env.DATABASE_URL
  ? new PostgresStore(process.env.DATABASE_URL, { ssl: process.env.DATABASE_SSL === '1' })
  : new MemoryStore();
if (prod && !process.env.DATABASE_URL) console.warn('DATABASE_URL is not set: games and ratings are kept in memory only');

const env = process.env;
const auth = new SupabaseVerifier({ url: env.SUPABASE_URL || undefined, jwtSecret: env.SUPABASE_JWT_SECRET || undefined });
if (!auth.enabled) console.warn('SUPABASE_URL is not set: sign-in is off, everyone plays as a guest');

let analysis: AnalysisQueue | undefined;
let engine: UciProcessEngine | undefined;
if (env.STOCKFISH_PATH) {
  engine = new UciProcessEngine({ path: env.STOCKFISH_PATH, options: { Threads: Number(env.STOCKFISH_THREADS ?? 1), Hash: Number(env.STOCKFISH_HASH_MB ?? 64) } });
  await engine.start();
  const evaluator = engineEvaluator(engine, { movetimeMs: Number(env.ANALYSIS_MOVETIME_MS ?? 300), multiPv: 2 });
  analysis = new AnalysisQueue({ store, evaluator, log: (m) => console.log(m) });
  console.log(`analysis engine: ${engine.name} ${engine.id}`);
  void analysis.backfill();
} else console.warn('STOCKFISH_PATH is not set: games are not analysed on the server');

const s = await startServer({
  port: Number(process.env.PORT ?? 8787),
  secret,
  store,
  auth,
  analysis,
  origins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
});
console.log(`arab-chess server on :${s.port}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { engine?.quit(); void s.close().then(() => process.exit(0)); });
