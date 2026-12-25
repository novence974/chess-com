/** Admin-only (middleware gate): store/read/delete the encrypted bot token. */
import { csrfOk, json } from '../../_lib/guard.ts';
import { deleteBotToken, readBotToken, storeBotToken, type TokenEnv } from '../../_lib/bot-token.ts';

interface Ctx { request: Request; env: TokenEnv }

export async function onRequest(ctx: Ctx): Promise<Response> {
  const { request, env } = ctx;
  if (!env.DB) return json({ error: 'accounts-not-activated' }, 503);
  if (request.method === 'GET') {
    const token = await readBotToken(env).catch(() => null);
    return json({ stored: !!token, token: token ?? undefined });
  }
  if (!csrfOk(request)) return json({ error: 'csrf' }, 403);
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({})) as { token?: unknown };
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token.length < 10 || token.length > 200) return json({ error: 'bad-token' }, 400);
    await storeBotToken(env, token);
    return json({ stored: true });
  }
  if (request.method === 'DELETE') {
    await deleteBotToken(env);
    return json({ stored: false });
  }
  return json({ error: 'method' }, 405);
}
