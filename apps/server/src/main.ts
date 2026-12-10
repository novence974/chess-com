/**
 * Entry point. Configuration from the environment:
 *   PORT            default 8787
 *   ARAB_SECRET     HMAC secret for player tokens (required when NODE_ENV=production)
 *   ALLOWED_ORIGINS comma-separated browser origins allowed to connect (production)
 *   DATABASE_URL    Postgres (Supabase) connection string; without it, storage is in memory
 *   DATABASE_SSL    "1" to connect over TLS (Supabase)
 */
import { randomBytes } from 'node:crypto';
import { startServer } from './server.ts';
import { MemoryStore, type Store } from './store.ts';
import { PostgresStore } from './pg-store.ts';

const prod = process.env.NODE_ENV === 'production';
const secret = process.env.ARAB_SECRET ?? (prod ? '' : randomBytes(32).toString('hex'));
if (!secret) { console.error('ARAB_SECRET is required in production'); process.exit(1); }

const store: Store = process.env.DATABASE_URL
  ? new PostgresStore(process.env.DATABASE_URL, { ssl: process.env.DATABASE_SSL === '1' })
  : new MemoryStore();
if (prod && !process.env.DATABASE_URL) console.warn('DATABASE_URL is not set: games and ratings are kept in memory only');

const s = await startServer({
  port: Number(process.env.PORT ?? 8787),
  secret,
  store,
  origins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
});
console.log(`arab-chess server on :${s.port}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void s.close().then(() => process.exit(0)); });
