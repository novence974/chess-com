import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gatedKind, parseCookies, rateLimit, supabaseConfig, verifySession } from './guard.ts';
import { onRequest } from '../_middleware.ts';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role: string) => `${b64({ alg: 'none' })}.${b64({ role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
const ENV = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_ANON_KEY: jwt('anon') };

function fakeSupabase(role: 'user' | 'admin') {
  return (async (url: string) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'u1', email: 'a@x.com' });
    if (url.includes('/rest/v1/profiles')) return Response.json([{ role }]);
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

const ctx = (path: string, env: object, cookie?: string) => ({
  request: new Request(`https://arab-chess.pages.dev${path}`, {
    headers: cookie ? { cookie } : {},
  }),
  env,
  next: async () => new Response('REAL-PAGE', { status: 200 }),
});

test('config refuses missing values and any service_role key', () => {
  assert.equal(supabaseConfig({}), null);
  assert.equal(supabaseConfig({ SUPABASE_URL: 'https://test.supabase.co', SUPABASE_ANON_KEY: jwt('service_role') }), null);
  assert.ok(supabaseConfig(ENV));
});

test('gated paths are recognised in all spellings', () => {
  assert.equal(gatedKind('/admin'), 'admin');
  assert.equal(gatedKind('/admin.html'), 'admin');
  assert.equal(gatedKind('/connect/'), 'connect');
  assert.equal(gatedKind('/api/admin/overview'), 'admin-api');
  assert.equal(gatedKind('/'), null);
  assert.deepEqual(parseCookies('a=1; ac_access=x%20y'), { a: '1', ac_access: 'x y' });
});

test('rate limiter allows the burst then refuses', () => {
  const key = `t-${Date.now()}`;
  assert.equal(rateLimit(key, 2, 60_000), true);
  assert.equal(rateLimit(key, 2, 60_000), true);
  assert.equal(rateLimit(key, 2, 60_000), false);
});

test('verifySession reads the role through RLS as the user', async () => {
  const cookie = `ac_access=${jwt('authenticated')}`;
  const admin = await verifySession(ENV, cookie, fakeSupabase('admin'));
  assert.equal(admin?.role, 'admin');
  const user = await verifySession(ENV, cookie, fakeSupabase('user'));
  assert.equal(user?.role, 'user');
  assert.equal(await verifySession(ENV, null, fakeSupabase('admin')), null);
});

test('middleware: guest and normal user never receive the real page', async () => {
  const realFetch = globalThis.fetch;
  try {
    // Guest: no cookie at all.
    globalThis.fetch = fakeSupabase('admin');
    for (const path of ['/admin', '/connect']) {
      const res = await onRequest(ctx(path, ENV) as never);
      assert.equal(res.status, 401, path);
      const body = await res.text();
      assert.ok(!body.includes('REAL-PAGE'), path);
      assert.ok(body.includes('دخول المدير'), path);
    }
    // Signed-in normal user: 403, still no real page, admin API refused too.
    globalThis.fetch = fakeSupabase('user');
    const cookie = `ac_access=${jwt('authenticated')}`;
    for (const path of ['/admin', '/connect']) {
      const res = await onRequest(ctx(path, ENV, cookie) as never);
      assert.equal(res.status, 403, path);
      assert.ok(!(await res.text()).includes('REAL-PAGE'), path);
    }
    const api = await onRequest(ctx('/api/admin/overview', ENV, cookie) as never);
    assert.equal(api.status, 403);
    // Admin: the real page is served.
    globalThis.fetch = fakeSupabase('admin');
    const ok = await onRequest(ctx('/admin', ENV, cookie) as never);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'REAL-PAGE');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('middleware before activation: /admin says not activated, /connect keeps owner lock', async () => {
  const admin = await onRequest(ctx('/admin', {}) as never);
  assert.equal(admin.status, 503);
  assert.ok((await admin.text()).includes('غير مفعّلة'));
  const connect = await onRequest(ctx('/connect', {}) as never);
  assert.equal(connect.status, 200);
  assert.equal(await connect.text(), 'REAL-PAGE');
  const api = await onRequest(ctx('/api/admin/overview', {}) as never);
  assert.equal(api.status, 503);
});
