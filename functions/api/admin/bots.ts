/** Admin-only (middleware gate): multiple independent bots, one panel each. */
import { csrfOk, json } from '../../_lib/guard.ts';
import { addBot, botToken, deleteBot, listBots, setBotToken, validBotName } from '../../_lib/bots.ts';
import type { TokenEnv } from '../../_lib/bot-token.ts';

interface Ctx { request: Request; env: TokenEnv }

export async function onRequest(ctx: Ctx): Promise<Response> {
  const { request, env } = ctx;
  if (!env.DB) return json({ error: 'accounts-not-activated' }, 503);
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (request.method === 'GET') {
    if (!id) return json({ bots: await listBots(env) });
    const found = await botToken(env, id);
    if (!found) return json({ error: 'no-such-bot' }, 404);
    return json({ bot: found.bot, token: found.token ?? undefined });
  }
  if (!csrfOk(request)) return json({ error: 'csrf' }, 403);
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({})) as { name?: unknown; token?: unknown };
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!validBotName(body.name)) return json({ error: 'bad-name' }, 400);
    if (token.length < 10 || token.length > 200) return json({ error: 'bad-token' }, 400);
    // Verify the token against Lichess and learn the real username; the
    // token itself is stored encrypted and never echoed back here.
    const acc = await fetch('https://lichess.org/api/account', {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.ok ? r.json() as Promise<any> : null).catch(() => null);
    if (!acc?.username) return json({ error: 'token-rejected-by-lichess' }, 400);
    const bot = await addBot(env, body.name, String(acc.username), token);
    return json({ bot, title: String(acc.title ?? '') }, 201);
  }
  if (request.method === 'PUT' && id) { // replace/clear one bot's token only
    const body = await request.json().catch(() => ({})) as { token?: unknown };
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token && (token.length < 10 || token.length > 200)) return json({ error: 'bad-token' }, 400);
    await setBotToken(env, id, token || null);
    return json({ stored: !!token });
  }
  if (request.method === 'DELETE' && id) {
    await deleteBot(env, id);
    return json({ deleted: id });
  }
  return json({ error: 'method' }, 405);
}
