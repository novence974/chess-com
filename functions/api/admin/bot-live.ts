/** Admin-only live game of one bot, fetched server-side.
 * The dashboard used to poll Lichess current-game from the browser every
 * 2s; visitors/owner hit Lichess 429 and the board silently froze while
 * the 24/7 bot was actually playing. This proxy uses the bot's stored
 * token (never returned), caches 4s per bot, and always answers JSON. */
import { json } from '../../_lib/guard.ts';
import { botToken } from '../../_lib/bots.ts';
import type { TokenEnv } from '../../_lib/bot-token.ts';

interface Ctx { request: Request; env: TokenEnv }
const cache = new Map<string, { at: number; body: unknown }>();

export async function onRequestGet(ctx: Ctx): Promise<Response> {
  const { request, env } = ctx;
  if (!env.DB) return json({ error: 'accounts-not-activated' }, 503);
  const id = new URL(request.url).searchParams.get('id') ?? 'northna';
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 4_000) return json(hit.body);
  const found = await botToken(env, id);
  if (!found?.bot.username) return json({ game: null, error: 'no-bot' }, 404);
  let body: unknown = { game: null };
  try {
    const res = await fetch(
      `https://lichess.org/api/user/${encodeURIComponent(found.bot.username)}/current-game`,
      {
        headers: {
          accept: 'application/json',
          'user-agent': 'arab-chess-bot/1.0 (https://arab-chess.pages.dev)',
          ...(found.token ? { authorization: `Bearer ${found.token}` } : {}),
        },
        signal: AbortSignal.timeout(6_000),
      });
    if (res.ok) {
      const g = await res.json() as Record<string, unknown>;
      body = { game: g?.id ? g : null, username: found.bot.username };
    } else if (res.status === 404) {
      body = { game: null, username: found.bot.username };
    } else {
      body = { game: null, username: found.bot.username, error: `lichess-${res.status}` };
    }
  } catch {
    body = { game: null, username: found.bot.username, error: 'lichess-unreachable' };
  }
  cache.set(id, { at: Date.now(), body });
  return json(body);
}
