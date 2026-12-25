import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseAuth, AuthError, authErrorText } from './auth.ts';
import { fetchAccountConfig, fetchServerSession } from './server-session.ts';

class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }

function fakeGoTrue() {
  const calls: { path: string; body: any; method: string }[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const session = { access_token: 'at', refresh_token: 'rt', expires_in: 3600, user: { id: 'u1', email: 'sara@x.com' } };
  const f = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://p.supabase.co', '');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, body, method: init.method ?? 'GET' });
    if (path === '/auth/v1/signup') return reply(200, body.email === 'new@x.com' ? { id: 'u2' } : session);
    if (path.startsWith('/auth/v1/token')) {
      return body.password === 'correct-horse' ? reply(200, session)
        : reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    if (path === '/auth/v1/recover') return reply(200, {});
    if (path === '/auth/v1/user' && init.method === 'PUT') return reply(200, { id: 'u1' });
    return reply(404, {});
  }) as typeof fetch;
  return { f, calls };
}

test('email + password: sign up, sign in, reset, update', async () => {
  const { f, calls } = fakeGoTrue();
  const auth = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: new Mem(), fetch: f });

  // Confirmation required: no session yet.
  assert.equal(await auth.signUp('new@x.com', 'correct-horse', 'https://site/admin'), null);
  assert.equal(calls[0]!.body.options.emailRedirectTo, 'https://site/admin');
  // Immediate session when confirmation is off.
  assert.equal((await auth.signUp('sara@x.com', 'correct-horse'))?.user.id, 'u1');

  await assert.rejects(auth.signInPassword('sara@x.com', 'wrong'),
    (e: unknown) => e instanceof AuthError && authErrorText(e).includes('غير صحيحة'));
  assert.equal((await auth.signInPassword('sara@x.com', 'correct-horse')).user.email, 'sara@x.com');

  await auth.resetPassword('sara@x.com', 'https://site/admin');
  assert.equal(calls.at(-1)!.body.options.redirectTo, 'https://site/admin');

  await auth.updatePassword('new-password-1', 'recovery-token');
  assert.equal(calls.at(-1)!.method, 'PUT');
  assert.equal(calls.at(-1)!.body.password, 'new-password-1');
});

test('email rate limit explains itself and points to Google; existing email is not a false confirm', async () => {
  const f = (async (url: string) => {
    const path = String(url);
    if (path.includes('/resend')) return new Response(JSON.stringify({}), { status: 200 });
    if (path.includes('/signup')) return new Response(JSON.stringify({ id: 'u9', identities: [] }), { status: 200 });
    return new Response(JSON.stringify({ error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' }), { status: 429 });
  }) as typeof fetch;
  const auth = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: new Mem(), fetch: f });
  await assert.rejects(auth.signUp('old@x.com', 'correct-horse'),
    (e: unknown) => e instanceof AuthError && authErrorText(e).includes('مسجّل من قبل'));
  await assert.rejects(auth.sendCode('old@x.com'),
    (e: unknown) => e instanceof AuthError && authErrorText(e).includes('Google'));
  await auth.resendConfirmation('old@x.com', 'https://site/admin');
});

test('validation happens before any request', async () => {
  const { f, calls } = fakeGoTrue();
  const auth = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: new Mem(), fetch: f });
  await assert.rejects(auth.signUp('not-an-email', 'correct-horse'), AuthError);
  await assert.rejects(auth.signUp('sara@x.com', 'short'), AuthError);
  await assert.rejects(auth.resetPassword('nope', 'https://site/admin'), AuthError);
  assert.equal(calls.length, 0);
});

test('server-session helpers degrade to not-configured without Functions', async () => {
  const boom = (async () => { throw new Error('offline'); }) as typeof fetch;
  assert.deepEqual(await fetchAccountConfig(boom), { configured: false });
  assert.deepEqual(await fetchServerSession(boom), { configured: false, signedIn: false, role: null });
  const html = (async () => new Response('<html>static host</html>', { status: 200 })) as typeof fetch;
  assert.deepEqual(await fetchServerSession(html), { configured: false, signedIn: false, role: null });
});
