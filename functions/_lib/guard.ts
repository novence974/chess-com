/**
 * Server-side admin gate for Cloudflare Pages (شطرنج العرب).
 *
 * The site is static, so /admin and /connect HTML would be public files.
 * This library is what the Pages Functions middleware uses to withhold that
 * HTML itself: a request only reaches the static file after the Function has
 * verified a Supabase session (HttpOnly cookies) AND profiles.role='admin'.
 *
 * Honest limits (also in apps/server/db/README-accounts.md):
 * - Hashed JS chunks under /assets/ stay fetchable by direct URL. They hold
 *   no secrets and no token (the bot token never leaves the owner's device,
 *   AES-GCM encrypted); the repo is open source anyway. What is gated is the
 *   page and every data API.
 * - Before Supabase env vars are set, accounts are "not activated": /admin
 *   shows that message and /connect keeps its previous owner-password lock
 *   only, so the live site does not break or lock the owner out.
 * - Rate limiting here is per-isolate in memory: a speed bump against
 *   guessing, not a global quota. Supabase Auth has its own limits too.
 */

export interface Env {
  /** Supabase project URL, e.g. https://abcd.supabase.co (public value). */
  SUPABASE_URL?: string;
  /** Supabase anon/publishable key (public). NEVER the service_role key. */
  SUPABASE_ANON_KEY?: string;
  /** '1' when the Google provider is enabled in Supabase Auth. */
  AUTH_GOOGLE?: string;
}

export const ACCESS_COOKIE = 'ac_access';
export const REFRESH_COOKIE = 'ac_refresh';
const REFRESH_MAX_AGE = 30 * 24 * 3600; // seconds; Supabase rotates refresh tokens

export function supabaseConfig(env: Env): { url: string; anonKey: string } | null {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const anonKey = (env.SUPABASE_ANON_KEY ?? '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || anonKey.length < 20) return null;
  // Refuse a service_role/secret key even if pasted by mistake: it must never
  // sit in Pages env where every Function (and a config leak) could reach it.
  if (/service_role|sb_secret_/i.test(anonKey)) return null;
  try {
    const payload = JSON.parse(atob(anonKey.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/') ?? ''));
    if (payload?.role && payload.role !== 'anon') return null;
  } catch { /* publishable keys are not JWTs; the checks above still apply */ }
  return { url, anonKey };
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function sessionCookies(access: string, refresh: string, expiresInSec: number): string[] {
  return [
    cookie(ACCESS_COOKIE, access, Math.max(60, Math.min(expiresInSec, 24 * 3600))),
    cookie(REFRESH_COOKIE, refresh, REFRESH_MAX_AGE),
  ];
}

export function clearedCookies(): string[] {
  return [cookie(ACCESS_COOKIE, '', 0), cookie(REFRESH_COOKIE, '', 0)];
}

/** Decode a JWT payload without verifying (expiry hint only; Supabase verifies). */
export function jwtExpiry(token: string): number {
  try {
    const p = JSON.parse(atob(token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/') ?? ''));
    return typeof p?.exp === 'number' ? p.exp * 1000 : 0;
  } catch { return 0; }
}

export interface SessionUser { id: string; email?: string }
export interface VerifiedSession {
  user: SessionUser;
  role: 'user' | 'admin';
  accessToken: string;
  /** Set-Cookie values when the session was refreshed and must be re-issued. */
  setCookies: string[];
}

type FetchFn = typeof fetch;

async function supabaseJson(
  cfg: { url: string; anonKey: string }, http: FetchFn,
  path: string, init: RequestInit, bearer?: string,
): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const res = await http(`${cfg.url}${path}`, {
      ...init,
      headers: {
        apikey: cfg.anonKey,
        'content-type': 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/**
 * Verify the cookie session against Supabase and read the caller's role.
 * The role read goes through PostgREST with the user's own JWT, so RLS is
 * what allows it (own profile row); no service_role anywhere.
 */
export async function verifySession(
  env: Env, cookieHeader: string | null, http: FetchFn = fetch, now = Date.now(),
): Promise<VerifiedSession | null> {
  const cfg = supabaseConfig(env);
  if (!cfg) return null;
  const cookies = parseCookies(cookieHeader);
  let access = cookies[ACCESS_COOKIE] ?? '';
  const refresh = cookies[REFRESH_COOKIE] ?? '';
  let setCookies: string[] = [];

  if ((!access || jwtExpiry(access) - now < 60_000) && refresh) {
    const r = await supabaseJson(cfg, http, '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!r.ok || !r.data?.access_token || !r.data?.refresh_token) return null;
    access = r.data.access_token;
    setCookies = sessionCookies(access, r.data.refresh_token, Number(r.data.expires_in ?? 3600));
  }
  if (!access) return null;

  const me = await supabaseJson(cfg, http, '/auth/v1/user', { method: 'GET' }, access);
  if (!me.ok || !me.data?.id) return null;
  const user: SessionUser = { id: String(me.data.id), ...(me.data.email ? { email: String(me.data.email) } : {}) };

  const prof = await supabaseJson(
    cfg, http,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
    { method: 'GET' }, access,
  );
  const role = prof.ok && Array.isArray(prof.data) && prof.data[0]?.role === 'admin' ? 'admin' : 'user';
  return { user, role, accessToken: access, setCookies };
}

/** Validate tokens a client just received from Supabase before cookie-ing them. */
export async function validateTokens(
  env: Env, access: unknown, refresh: unknown, http: FetchFn = fetch,
): Promise<{ user: SessionUser; setCookies: string[] } | null> {
  const cfg = supabaseConfig(env);
  if (!cfg) return null;
  if (typeof access !== 'string' || typeof refresh !== 'string') return null;
  if (access.length < 20 || access.length > 4096 || refresh.length < 10 || refresh.length > 4096) return null;
  const me = await supabaseJson(cfg, http, '/auth/v1/user', { method: 'GET' }, access);
  if (!me.ok || !me.data?.id) return null;
  const expiresIn = Math.max(60, Math.round((jwtExpiry(access) - Date.now()) / 1000) || 3600);
  return {
    user: { id: String(me.data.id), ...(me.data.email ? { email: String(me.data.email) } : {}) },
    setCookies: sessionCookies(access, refresh, expiresIn),
  };
}

/** Query PostgREST as the signed-in user (RLS decides what comes back). */
export async function restAsUser(
  env: Env, accessToken: string, path: string, http: FetchFn = fetch,
): Promise<{ ok: boolean; status: number; data: any }> {
  const cfg = supabaseConfig(env);
  if (!cfg) return { ok: false, status: 503, data: null };
  return supabaseJson(cfg, http, path, { method: 'GET' }, accessToken);
}

// ------------------------------------------------------------- rate limiting
const buckets = new Map<string, { count: number; resetAt: number }>();

/** Fixed-window limiter. Returns false when the caller must wait. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    return true;
  }
  b.count++;
  return b.count <= limit;
}

export function clientKey(request: Request, scope: string): string {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  return `${scope}:${ip}`;
}

/**
 * CSRF guard for state-changing Function calls: same-origin Origin (when the
 * browser sends one) plus a custom header a cross-site form cannot set.
 * Session cookies are SameSite=Lax on top of this.
 */
export function csrfOk(request: Request): boolean {
  if (request.headers.get('x-ac-request') !== '1') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export function json(body: unknown, status = 200, setCookies: string[] = []): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'x-frame-options': 'DENY',
  });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}

/** Which paths the middleware gates, normalised (/admin, /admin.html, /admin/). */
export function gatedKind(pathname: string): 'admin' | 'connect' | 'admin-api' | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/admin' || p === '/admin.html') return 'admin';
  if (p === '/connect' || p === '/connect.html') return 'connect';
  if (p.startsWith('/api/admin/')) return 'admin-api';
  return null;
}
