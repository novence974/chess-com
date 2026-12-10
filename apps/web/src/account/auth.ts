/**
 * Sign-in with Supabase Auth, spoken to directly over its REST API (no Supabase library: a few
 * kilobytes instead of a large bundle, and no lock-in beyond the standard endpoints).
 *
 * Methods: a six-digit code sent by email (no password to remember or leak), and, when the
 * project enables it, Google. The session (access and refresh tokens) is kept in localStorage
 * and refreshed shortly before it expires.
 */

export interface AuthSession { accessToken: string; refreshToken: string; expiresAt: number; user: { id: string; email?: string } }

export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

const KEY = 'arab-chess:auth';

export class AuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

interface TokenReply { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user?: { id: string; email?: string } }

export class SupabaseAuth {
  session: AuthSession | null = null;
  onChange: (s: AuthSession | null) => void = () => undefined;
  private readonly url: string;
  private readonly anonKey: string;
  private readonly kv: KeyValue | null;
  private readonly http: typeof fetch;
  private readonly now: () => number;
  private refreshing: Promise<AuthSession | null> | null = null;

  constructor(url: string, anonKey: string, o: { storage?: KeyValue | null; fetch?: typeof fetch; now?: () => number } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.anonKey = anonKey;
    this.kv = o.storage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : o.storage;
    this.http = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? (() => Date.now());
    try { const raw = this.kv?.getItem(KEY); this.session = raw ? JSON.parse(raw) as AuthSession : null; } catch { this.session = null; }
  }

  get signedIn(): boolean { return !!this.session; }

  /** Email a one-time code (also creates the account on first use). */
  async sendCode(email: string): Promise<void> {
    await this.call('/auth/v1/otp', { email: email.trim(), create_user: true });
  }

  /** Exchange the emailed code for a session. */
  async verifyCode(email: string, code: string): Promise<AuthSession> {
    const r = await this.call<TokenReply>('/auth/v1/verify', { type: 'email', email: email.trim(), token: code.trim() });
    return this.store(r);
  }

  /** Where to send the browser to sign in with Google; it comes back with the tokens in the URL hash. */
  googleUrl(returnTo: string): string {
    return `${this.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(returnTo)}`;
  }

  /**
   * Finish a redirect sign-in (Google, or a magic link) from location.hash. Returns true when the
   * hash held a session; the caller then clears the hash.
   */
  async takeRedirect(hash: string): Promise<boolean> {
    const p = new URLSearchParams(hash.replace(/^#/, ''));
    const access = p.get('access_token'), refresh = p.get('refresh_token');
    if (!access || !refresh) return false;
    const user = await this.call<{ id: string; email?: string }>('/auth/v1/user', undefined, access);
    this.store({ access_token: access, refresh_token: refresh, expires_in: Number(p.get('expires_in') ?? 3600), user });
    return true;
  }

  /** A valid access token (refreshed when it is about to expire), or null when signed out. */
  async accessToken(): Promise<string | null> {
    const s = this.session;
    if (!s) return null;
    if (s.expiresAt - this.now() > 60_000) return s.accessToken;
    this.refreshing ??= this.refresh().finally(() => { this.refreshing = null; });
    return (await this.refreshing)?.accessToken ?? null;
  }

  async signOut(): Promise<void> {
    const s = this.session;
    this.set(null);
    if (s) { try { await this.call('/auth/v1/logout', {}, s.accessToken); } catch { /* signed out locally either way */ } }
  }

  private async refresh(): Promise<AuthSession | null> {
    const s = this.session;
    if (!s) return null;
    try {
      return this.store(await this.call<TokenReply>('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refreshToken }));
    } catch (e) {
      // A refused refresh token means the session is over; a network failure keeps it for later.
      if (e instanceof AuthError && e.code !== 'network') this.set(null);
      return null;
    }
  }

  private store(r: TokenReply): AuthSession {
    if (!r.access_token || !r.refresh_token || !r.user?.id) throw new AuthError('bad-reply', 'Unexpected sign-in reply');
    const expiresAt = r.expires_at ? r.expires_at * 1000 : this.now() + (r.expires_in ?? 3600) * 1000;
    const s: AuthSession = { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt, user: { id: r.user.id, ...(r.user.email ? { email: r.user.email } : {}) } };
    this.set(s);
    return s;
  }

  private set(s: AuthSession | null) {
    this.session = s;
    try { if (s) this.kv?.setItem(KEY, JSON.stringify(s)); else this.kv?.removeItem(KEY); } catch { /* storage blocked */ }
    this.onChange(s);
  }

  private async call<T = unknown>(path: string, body?: unknown, bearer?: string): Promise<T> {
    let res: Response;
    try {
      res = await this.http(`${this.url}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { apikey: this.anonKey, 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw new AuthError('network', 'No connection'); }
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) throw new AuthError(data?.error_code ?? data?.error ?? `http-${res.status}`, data?.msg ?? data?.error_description ?? data?.message ?? `HTTP ${res.status}`);
    return data as T;
  }
}

/** Arabic message for an auth error. */
export function authErrorText(e: unknown): string {
  const code = e instanceof AuthError ? e.code : '';
  if (code === 'network') return 'لا يوجد اتصال. حاول مرة أخرى.';
  if (code === 'otp_expired' || code === 'invalid_grant' || code === 'http-403') return 'الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً.';
  if (code === 'over_email_send_rate_limit' || code === 'http-429') return 'طلبات كثيرة. انتظر دقيقة ثم حاول.';
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'البريد الإلكتروني غير صالح.';
  return 'تعذّر تسجيل الدخول. حاول مرة أخرى.';
}
