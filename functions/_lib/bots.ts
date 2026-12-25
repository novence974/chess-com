/**
 * Multiple independent bots. Each bot row owns its display name, Lichess
 * username and AES-256-GCM encrypted token; dashboards address one bot by
 * id (?bot=<id>) so settings, log, chart and token never mix between bots.
 * Northna (the original bot) is seeded from the legacy single-token row.
 */
import { decryptToken, encryptToken, type TokenEnv } from './bot-token.ts';

export interface BotInfo { id: string; name: string; username: string; hasToken: boolean; createdAt: number }

export const botSlug = (name: string): string =>
  name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'bot';
export const validBotName = (name: unknown): name is string =>
  typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 40;

async function ensure(env: TokenEnv): Promise<void> {
  await env.DB!.prepare(
    `CREATE TABLE IF NOT EXISTS bots(
       id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '',
       token_enc TEXT, created_at INTEGER NOT NULL)`).run();
  const count = await env.DB!.prepare('SELECT COUNT(*) AS n FROM bots').first<any>();
  if (Number(count?.n ?? 0) === 0) {
    const legacy = await env.DB!.prepare("SELECT value FROM settings WHERE key='bot_token_enc'").first<any>();
    await env.DB!.prepare('INSERT INTO bots(id,name,username,token_enc,created_at) VALUES(?,?,?,?,?)')
      .bind('northna', 'Northna', 'chessarab-bot', legacy ? String(legacy.value) : null, Date.now()).run();
  }
}

export async function listBots(env: TokenEnv): Promise<BotInfo[]> {
  await ensure(env);
  const { results } = await env.DB!.prepare(
    'SELECT id,name,username,token_enc,created_at FROM bots ORDER BY created_at').all<any>();
  return results.map((r) => ({
    id: String(r.id), name: String(r.name), username: String(r.username ?? ''),
    hasToken: !!r.token_enc, createdAt: Number(r.created_at),
  }));
}

export async function addBot(env: TokenEnv, name: string, username: string, token: string): Promise<BotInfo> {
  await ensure(env);
  let id = botSlug(name);
  const taken = new Set((await listBots(env)).map((b) => b.id));
  for (let i = 2; taken.has(id); i++) id = `${botSlug(name)}-${i}`;
  const createdAt = Date.now();
  await env.DB!.prepare('INSERT INTO bots(id,name,username,token_enc,created_at) VALUES(?,?,?,?,?)')
    .bind(id, name.trim(), username, await encryptToken(env, token), createdAt).run();
  return { id, name: name.trim(), username, hasToken: true, createdAt };
}

/** Plaintext only ever returned to a verified admin session (middleware). */
export async function botToken(env: TokenEnv, id: string): Promise<{ bot: BotInfo; token: string | null } | null> {
  await ensure(env);
  const r = await env.DB!.prepare('SELECT id,name,username,token_enc,created_at FROM bots WHERE id=?')
    .bind(id).first<any>();
  if (!r) return null;
  return {
    bot: { id: String(r.id), name: String(r.name), username: String(r.username ?? ''), hasToken: !!r.token_enc, createdAt: Number(r.created_at) },
    token: r.token_enc ? await decryptToken(env, String(r.token_enc)).catch(() => null) : null,
  };
}

export async function setBotToken(env: TokenEnv, id: string, token: string | null): Promise<boolean> {
  await ensure(env);
  const r = await env.DB!.prepare('UPDATE bots SET token_enc=? WHERE id=?')
    .bind(token ? await encryptToken(env, token) : null, id).run();
  return Number(r?.meta?.changes ?? 1) > 0;
}

export async function deleteBot(env: TokenEnv, id: string): Promise<void> {
  await ensure(env);
  await env.DB!.prepare('DELETE FROM bots WHERE id=?').bind(id).run();
}
