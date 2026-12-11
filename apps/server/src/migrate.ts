/**
 * Apply db/schema.sql to the database in DATABASE_URL (idempotent: safe to run on every deploy).
 * On a plain Postgres (local development, tests) the Supabase `auth` schema does not exist, so a
 * minimal stand-in is created first; on Supabase the real one is used untouched.
 *   DATABASE_URL=postgres://… [DATABASE_SSL=1] npm run migrate -w apps/server
 */
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export async function migrate(connectionString: string, opts: { ssl?: boolean } = {}): Promise<void> {
  // Supabase needs TLS; its pooler's certificate is not in Node's default store (same as PostgresStore).
  const c = new pg.Client({ connectionString, ...(opts.ssl ? { ssl: { rejectUnauthorized: false } } : {}) });
  await c.connect();
  try {
    const hasAuth = (await c.query(`select 1 from information_schema.schemata where schema_name = 'auth'`)).rowCount;
    if (!hasAuth) {
      await c.query(`create schema auth;
        create table auth.users (id uuid primary key);
        create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
    }
    await c.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  } finally { await c.end(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is required'); process.exit(1); }
  await migrate(url, { ssl: process.env.DATABASE_SSL === '1' });
  console.log('schema applied');
}
