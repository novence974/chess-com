/** Admin-only exchange lock between the /connect tab bot and the 24/7
 * Worker (same Lichess token = one event stream). The tab POSTs a short
 * lease heartbeat while it runs and DELETEs it on stop; this function
 * forwards to the Worker authenticated with the bot's own stored token,
 * which never reaches the browser beyond the admin session. */
import { csrfOk, json } from '../../_lib/guard.ts';
import { botToken } from '../../_lib/bots.ts';
import type { TokenEnv } from '../../_lib/bot-token.ts';

const WORKER_LEASE = 'https://arab-bot-24h.mr-novence.workers.dev/tab-lease';

interface Ctx { request: Request; env: TokenEnv }

export async function onRequest(ctx: Ctx): Promise<Response> {
  const { request, env } = ctx;
  if (!env.DB) return json({ error: 'accounts-not-activated' }, 503);
  if (request.method !== 'POST' && request.method !== 'DELETE') {
    return json({ error: 'method' }, 405);
  }
  if (!csrfOk(request)) return json({ error: 'csrf' }, 403);
  const id = new URL(request.url).searchParams.get('id') ?? 'northna';
  const found = await botToken(env, id);
  if (!found?.token) return json({ error: 'no-token' }, 404);
  try {
    const res = await fetch(WORKER_LEASE, {
      method: request.method,
      headers: { Authorization: `Bearer ${found.token}` },
      signal: AbortSignal.timeout(6000),
    });
    const body = await res.json().catch(() => ({})) as Record<string, unknown>;
    return json(body, res.ok ? 200 : 502);
  } catch {
    return json({ error: 'worker-unreachable' }, 502);
  }
}
