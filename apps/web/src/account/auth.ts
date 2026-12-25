/**
 * Sign-in with Supabase Auth, spoken to directly over its REST API (no Supabase library: a few
 * kilobytes instead of a large bundle, and no lock-in beyond the standard endpoints).
 *
 * Methods: email + password (sign up / sign in / reset), a six-digit code sent by email, and,
 * when the project enables it, Google. The session (access and refresh tokens) is kept in
 * localStorage so signing in survives closing the tab (a sessionStorage-only
 * login read as "broken": every new tab demanded sign-in again), refreshed
 * shortly before it expires; server-session.ts
 * additionally mirrors it into HttpOnly cookies so Pages Functions can gate /admin and
 * /connect server-side. An XSS on this origin could read it; the full fix is an HttpOnly proxy, later.
 * Only the public anon/publishable key is ever used here — never service_role.
 */
import { SESSION_KEYS, clearValue, legacyStore, migrateValue, sessionStore, writeValue, type KeyValue } from '../token-storage.ts';

export type { KeyValue };

export interface AuthSession { accessToken: string; refreshToken: string; expiresAt: number; user: { id: string; email?: string } }

const KEY = SESSION_KEYS.auth;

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
  private readonly legacy: KeyValue | null;
  private readonly http: typeof fetch;
  private readonly now: () => number;
  private refreshing: Promise<AuthSession | null> | null = null;

  constructor(url: string, anonKey: string, o: { storage?: KeyValue | null; legacyStorage?: KeyValue | null; fetch?: typeof fetch; now?: () => number } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.anonKey = anonKey;
    this.kv = o.storage === undefined ? (legacyStore() ?? sessionStore()) : o.storage;
    // Migrate (and delete) a pre-change localStorage session only for the real browser
    // stores, or when a caller hands both stores in explicitly (tests).
    this.legacy = o.legacyStorage === undefined ? null : o.legacyStorage;
    this.http = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? (() => Date.now());
    try { const raw = migrateValue(KEY, this.kv, this.legacy); this.session = raw ? JSON.parse(raw) as AuthSession : null; } catch { this.session = null; }
  }

  get signedIn(): boolean { return !!this.session; }

  /**
   * Create an account with email + password. Returns the session when the project signs the
   * user in immediately, or null when email confirmation is required first (the confirmation
   * link returns to `returnTo` with tokens in the hash, taken by takeRedirect).
   */
  async signUp(email: string, password: string, returnTo?: string): Promise<AuthSession | null> {
    assertEmail(email); assertPassword(password);
    const r = await this.call<TokenReply & { id?: string }>('/auth/v1/signup', {
      email: email.trim(), password,
      ...(returnTo ? { options: { emailRedirectTo: returnTo } } : {}),
    });
    // Supabase answers an already-registered email with a user whose identities
    // list is empty (anti-enumeration); surface it instead of a false "confirm".
    const identities = (r as { identities?: unknown[] }).identities;
    if (!r.access_token && Array.isArray(identities) && identities.length === 0) {
      throw new AuthError('user_already_exists', 'User already registered');
    }
    return r.access_token && r.refresh_token ? this.store(r) : null;
  }

  /** Sign in with email + password. */
  async signInPassword(email: string, password: string): Promise<AuthSession> {
    assertEmail(email);
    if (!password) throw new AuthError('validation_failed', 'Password required');
    const r = await this.call<TokenReply>('/auth/v1/token?grant_type=password', {
      email: email.trim(), password,
    });
    return this.store(r);
  }

  /**
   * Email a password-reset link. It returns to `returnTo` with type=recovery tokens in the
   * hash; pass that access token to updatePassword. Supabase answers the same whether or not
   * the email is registered, so this never reveals which emails have accounts.
   */
  async resetPassword(email: string, returnTo: string): Promise<void> {
    assertEmail(email);
    await this.call('/auth/v1/recover', { email: email.trim(), options: { redirectTo: returnTo } });
  }

  /** Set a new password. With no token, uses the current session's. */
  async updatePassword(password: string, accessToken?: string): Promise<void> {
    assertPassword(password);
    const token = accessToken ?? await this.accessToken();
    if (!token) throw new AuthError('signed-out', 'No session');
    await this.call('/auth/v1/user', { password }, token, 'PUT');
  }

  /** Re-send the signup confirmation email. */
  async resendConfirmation(email: string, returnTo?: string): Promise<void> {
    assertEmail(email);
    await this.call('/auth/v1/resend', {
      type: 'signup', email: email.trim(),
      ...(returnTo ? { options: { emailRedirectTo: returnTo } } : {}),
    });
  }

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
    const err = p.get('error_code') ?? p.get('error');
    if (err) throw new AuthError(err, p.get('error_description') ?? err);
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
    if (s) writeValue(KEY, JSON.stringify(s), this.kv, this.legacy); else clearValue(KEY, this.kv, this.legacy);
    this.onChange(s);
  }

  private async call<T = unknown>(path: string, body?: unknown, bearer?: string, method?: string): Promise<T> {
    let res: Response;
    try {
      res = await this.http(`${this.url}${path}`, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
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

export function assertEmail(email: string): void {
  if (!/^\S+@\S+\.\S+$/.test(email.trim()) || email.trim().length > 254) {
    throw new AuthError('email_address_invalid', 'Invalid email');
  }
}

export function assertPassword(password: string): void {
  if (password.length < 8 || password.length > 256) {
    throw new AuthError('weak_password', 'Password must be at least 8 characters');
  }
}

/** Arabic message for an auth error. */
export function authErrorText(e: unknown): string {
  const code = e instanceof AuthError ? e.code : '';
  if (code === 'network') return 'لا يوجد اتصال. حاول مرة أخرى.';
  if (code === 'otp_expired' || code === 'http-403') return 'الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً.';
  if (code === 'invalid_credentials' || code === 'invalid_grant') return 'البريد أو كلمة المرور غير صحيحة.';
  if (code === 'user_already_exists' || code === 'email_exists') return 'هذا البريد مسجّل من قبل؛ سجّل الدخول أو استرجع كلمة المرور.';
  if (code === 'weak_password') return 'كلمة المرور قصيرة؛ ٨ أحرف على الأقل.';
  if (code === 'email_not_confirmed') return 'أكّد بريدك من الرسالة التي وصلتك، ثم سجّل الدخول.';
  if (code === 'over_email_send_rate_limit') return 'خدمة البريد وصلت حد الإرسال المجاني مؤقتاً، فلم تصل الرسالة. ادخل بحساب Google الآن، أو حاول بالبريد بعد ساعة.';
  if (code === 'over_request_rate_limit' || code === 'http-429') return 'طلبات كثيرة. انتظر دقيقة ثم حاول، أو ادخل بحساب Google.';
  if (code === 'otp_disabled' || code === 'email_provider_disabled') return 'الدخول بالبريد متوقف مؤقتاً. ادخل بحساب Google.';
  if (code === 'access_denied') return 'أُلغي تسجيل الدخول. حاول مرة أخرى.';
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'البريد الإلكتروني غير صالح.';
  return 'تعذّر تسجيل الدخول. حاول مرة أخرى.';
}
