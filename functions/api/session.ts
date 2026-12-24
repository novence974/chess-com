/**
 * /api/session — bridges a Supabase sign-in (tokens in the browser) to
 * HttpOnly cookies the middleware can verify server-side.
 *   POST   {access_token, refresh_token} → validate with Supabase, set cookies
 *   GET    → {configured, signedIn, role, email?} (never returns tokens)
 *   DELETE → clear cookies (sign out of the server session)
 */
import {
  clearedCookies, clientKey, csrfOk, json, rateLimit, supabaseConfig,
  validateTokens, verifySession, type Env,
} from '../_lib/guard.ts';

interface Ctx { request: Request; env: Env }

export async function onRequestGet(ctx: Ctx): Promise<Response> {
  if (!supabaseConfig(ctx.env)) return json({ configured: false, signedIn: false, role: null });
  if (!rateLimit(clientKey(ctx.request, 'session-get'), 120, 60_000)) {
    return json({ error: 'rate-limited' }, 429);
  }
  const s = await verifySession(ctx.env, ctx.request.headers.get('cookie'));
  if (!s) return json({ configured: true, signedIn: false, role: null });
  return json(
    { configured: true, signedIn: true, role: s.role, email: s.user.email ?? null },
    200, s.setCookies,
  );
}

export async function onRequestPost(ctx: Ctx): Promise<Response> {
  if (!supabaseConfig(ctx.env)) return json({ error: 'accounts-not-activated' }, 503);
  if (!csrfOk(ctx.request)) return json({ error: 'csrf' }, 403);
  if (!rateLimit(clientKey(ctx.request, 'session-post'), 30, 60_000)) {
    return json({ error: 'rate-limited' }, 429);
  }
  let body: any;
  try {
    const text = await ctx.request.text();
    if (text.length > 16_384) return json({ error: 'too-large' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad-json' }, 400);
  }
  const v = await validateTokens(ctx.env, body?.access_token, body?.refresh_token);
  if (!v) return json({ error: 'invalid-session' }, 401);
  return json({ ok: true, email: v.user.email ?? null }, 200, v.setCookies);
}

export async function onRequestDelete(ctx: Ctx): Promise<Response> {
  if (!csrfOk(ctx.request)) return json({ error: 'csrf' }, 403);
  return json({ ok: true }, 200, clearedCookies());
}
