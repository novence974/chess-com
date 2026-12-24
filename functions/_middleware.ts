/**
 * Pages Functions middleware: the server-side gate for /admin and /connect.
 *
 * - Not configured (no Supabase env vars): /admin shows "accounts not
 *   activated yet"; /connect passes through to its existing owner-password
 *   lock, so the live site neither breaks nor locks the owner out.
 * - Configured: the static HTML is served ONLY to a verified admin session
 *   (HttpOnly cookie → Supabase verifies → profiles.role = 'admin').
 *   Guests get the login page instead of the real page; signed-in non-admins
 *   get 403 with the same login page (and a sign-out button). Bot tools and
 *   admin data never reach them. /api/admin/* is gated the same way.
 */
import {
  clientKey, gatedKind, json, rateLimit, supabaseConfig, verifySession, type Env,
} from './_lib/guard.ts';
import { htmlResponse, loginPage, notActivatedPage } from './_lib/login-page.ts';

interface Ctx {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
}

export async function onRequest(ctx: Ctx): Promise<Response> {
  const url = new URL(ctx.request.url);
  const kind = gatedKind(url.pathname);
  if (!kind) return ctx.next();

  const cfg = supabaseConfig(ctx.env);
  if (!cfg) {
    if (kind === 'connect') return ctx.next(); // owner-password lock only, pre-activation
    if (kind === 'admin-api') return json({ error: 'accounts-not-activated' }, 503);
    return htmlResponse(notActivatedPage(), 503);
  }

  if (!rateLimit(clientKey(ctx.request, 'gate'), 120, 60_000)) {
    return kind === 'admin-api'
      ? json({ error: 'rate-limited' }, 429)
      : htmlResponse('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">'
        + '<title>طلبات كثيرة</title><p>طلبات كثيرة. انتظر دقيقة ثم حاول.</p>', 429);
  }

  const session = await verifySession(ctx.env, ctx.request.headers.get('cookie'));
  if (session?.role === 'admin') {
    const res = await ctx.next();
    if (!session.setCookies.length) return res;
    const headers = new Headers(res.headers);
    for (const c of session.setCookies) headers.append('set-cookie', c);
    headers.set('cache-control', 'no-store');
    return new Response(res.body, { status: res.status, headers });
  }

  if (kind === 'admin-api') {
    return json({ error: session ? 'forbidden' : 'unauthorized' }, session ? 403 : 401);
  }
  const next = kind === 'connect' ? '/connect' : '/admin';
  const page = loginPage({
    supabaseUrl: cfg.url,
    anonKey: cfg.anonKey,
    google: ctx.env.AUTH_GOOGLE === '1',
    next,
    notAdmin: !!session,
  });
  // Guests: 401 login page in place of the real HTML. Non-admins: 403.
  return htmlResponse(page, session ? 403 : 401);
}
