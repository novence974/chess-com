import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseAuth, AuthError, authErrorText } from './auth.ts';
import { mergeCards, planDownload, planUpload, syncAccount, chunks, type SyncDeps } from './sync.ts';
import type { GameRecord } from '../profile/archive.ts';
import type { MistakeCard } from '@arab-chess/coach';
import type { GameReport } from '@arab-chess/analysis';

class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }

function fakeGoTrue() {
  const calls: { path: string; body: any; headers: any }[] = [];
  let n = 0;
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const f = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://p.supabase.co', '');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, body, headers: init.headers });
    if (path === '/auth/v1/otp') return reply(200, {});
    if (path === '/auth/v1/verify') return body.token === '123456' ? reply(200, { access_token: `a${++n}`, refresh_token: `r${n}`, expires_in: 3600, user: { id: 'u1', email: body.email } }) : reply(403, { error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
    if (path.startsWith('/auth/v1/token')) return body.refresh_token === 'dead' ? reply(400, { error_code: 'refresh_token_not_found' }) : reply(200, { access_token: `a${++n}`, refresh_token: `r${n}`, expires_in: 3600, user: { id: 'u1' } });
    if (path === '/auth/v1/user') return reply(200, { id: 'u2', email: 'g@x.com' });
    if (path === '/auth/v1/logout') return new Response(null, { status: 204 });
    return reply(404, {});
  }) as typeof fetch;
  return { f, calls };
}

test('email code sign-in, refresh before expiry, sign-out; the session survives a reload', async () => {
  let clock = 1_000_000;
  const kv = new Mem();
  const { f, calls } = fakeGoTrue();
  const auth = new SupabaseAuth('https://p.supabase.co/', 'anon', { storage: kv, fetch: f, now: () => clock });
  await auth.sendCode(' sara@x.com ');
  assert.deepEqual(calls[0]!.body, { email: 'sara@x.com', create_user: true });
  assert.equal(calls[0]!.headers.apikey, 'anon');
  await assert.rejects(auth.verifyCode('sara@x.com', '000000'), (e: unknown) => e instanceof AuthError && authErrorText(e).includes('الرمز'));
  const s = await auth.verifyCode('sara@x.com', '123456');
  assert.equal(s.user.email, 'sara@x.com');
  assert.equal(await auth.accessToken(), 'a1');
  // Reload: same session from storage.
  const again = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: kv, fetch: f, now: () => clock });
  assert.equal(again.session?.user.id, 'u1');
  // Near expiry: refreshed once even with concurrent callers.
  clock += 3600_000 - 30_000;
  const [t1, t2] = await Promise.all([again.accessToken(), again.accessToken()]);
  assert.equal(t1, 'a2'); assert.equal(t2, 'a2');
  assert.equal(calls.filter((c) => c.path.startsWith('/auth/v1/token')).length, 1);
  await again.signOut();
  assert.equal(again.session, null); assert.equal(kv.getItem('arab-chess:auth'), null);
  assert.equal(await again.accessToken(), null);
});

test('a legacy localStorage session migrates to sessionStorage and the old copy is deleted', async () => {
  const session = new Mem(); const legacy = new Mem();
  legacy.setItem('arab-chess:auth', JSON.stringify({ accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + 3600_000, user: { id: 'u1' } }));
  const { f } = fakeGoTrue();
  const auth = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: session, legacyStorage: legacy, fetch: f });
  assert.equal(auth.signedIn, true, 'the upgrade itself does not sign the player out');
  assert.equal(await auth.accessToken(), 'a1');
  assert.ok(session.getItem('arab-chess:auth'));
  assert.equal(legacy.getItem('arab-chess:auth'), null);
  await auth.signOut();
  assert.equal(session.getItem('arab-chess:auth'), null);
  assert.equal(legacy.getItem('arab-chess:auth'), null);
});

test('a refused refresh token ends the session; Google redirect hash is taken', async () => {
  const kv = new Mem();
  kv.setItem('arab-chess:auth', JSON.stringify({ accessToken: 'x', refreshToken: 'dead', expiresAt: 0, user: { id: 'u1' } }));
  const { f } = fakeGoTrue();
  const auth = new SupabaseAuth('https://p.supabase.co', 'anon', { storage: kv, fetch: f });
  assert.equal(await auth.accessToken(), null);
  assert.equal(auth.session, null);
  assert.match(auth.googleUrl('https://arab-chess.example/?x=1'), /provider=google&redirect_to=https%3A%2F%2Farab-chess/);
  assert.equal(await auth.takeRedirect('#foo=1'), false);
  assert.equal(await auth.takeRedirect('#access_token=at&refresh_token=rt&expires_in=3600&token_type=bearer'), true);
  assert.deepEqual(auth.session?.user, { id: 'u2', email: 'g@x.com' });
});

const rec = (id: string, white: string, black: string, humans: ('w' | 'b')[], endedAt = 1): GameRecord => ({
  id, names: { w: white, b: black }, humans, mode: 'ai', startFen: 'x', moves: ['e2e4'], sans: ['e4'],
  result: { score: '1-0', winner: 'w', reason: 'checkmate', reasonText: '' }, startedAt: 0, endedAt, tc: '10+0', tcName: '', status: 'done',
});
const card = (id: string, seen: number, due: number): MistakeCard => ({ id, gameId: id.split(':')[0]!, ply: 1, fen: 'x', moves: ['e2e4'], box: seen + 1, due, seen } as MistakeCard);

test('upload plan: only my games, missing or newly analysed; download plan: what this device lacks', () => {
  const local = [rec('g1', 'خليل', 'محرك العرب · 3', ['w']), rec('g2', 'Sara', ' خليل ', ['w', 'b']), rec('g3', 'سالم', 'محرك', ['w']), rec('g4', 'خليل', 'x', ['w'])];
  const reports = new Map([['g4', { gameId: 'g4' } as GameReport]]);
  const remote = [{ id: 'g2', endedAt: 1, hasReport: false }, { id: 'g4', endedAt: 1, hasReport: false }, { id: 'g9', endedAt: 1, hasReport: true }];
  assert.deepEqual(planUpload(local, reports, 'خليل', remote).map((r) => r.id), ['g1', 'g4']);
  assert.deepEqual(planDownload(local, remote), ['g9']);
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('cards merge: union, the more practised copy wins, only changes go up', () => {
  const local = [card('a:1', 3, 50), card('b:1', 0, 10), card('c:1', 1, 10)];
  const remote = [card('a:1', 1, 99), card('b:1', 2, 20), card('d:1', 0, 5)];
  const { merged, upload } = mergeCards(local, remote);
  const by = Object.fromEntries(merged.map((c) => [c.id, c.seen]));
  assert.deepEqual(by, { 'a:1': 3, 'b:1': 2, 'c:1': 1, 'd:1': 0 });
  assert.deepEqual(upload.map((c) => c.id).sort(), ['a:1', 'c:1']);
});

test('full sync against a fake account', async () => {
  const server = { items: new Map<string, any>([['g9', { id: 'g9', endedAt: 5, record: rec('g9', 'خليل', 'x', ['w'], 5), report: { gameId: 'g9' } }]]), cards: [card('z:1', 1, 1)] as MistakeCard[] };
  const saved: string[] = [], savedReports: string[] = [];
  let cards: MistakeCard[] = [card('g1:3', 0, 1)];
  const d: SyncDeps = {
    api: async <T,>(path: string, body?: any): Promise<T> => {
      if (path === '/api/me/external') return { accounts: [] } as T;
      if (path === '/api/me/archive?index=1') return { items: [...server.items.values()].map((x) => ({ id: x.id, endedAt: x.endedAt, hasReport: !!x.report })) } as T;
      if (path.startsWith('/api/me/archive?ids=')) { const ids = path.split('=')[1]!.split(','); return { items: ids.map((i) => server.items.get(i)) } as T; }
      if (path === '/api/me/archive') { for (const x of body.items) server.items.set(x.id, x); return {} as T; }
      if (path === '/api/me/cards' && !body) return { cards: server.cards } as T;
      if (path === '/api/me/cards') { for (const x of body.cards) server.cards.push(x.card); return {} as T; }
      throw new Error(path);
    },
    allRecords: async () => [rec('g1', 'خليل', 'محرك', ['w']), rec('g3', 'سالم', 'محرك', ['w'])],
    allReports: async () => [{ gameId: 'g1' } as GameReport],
    saveRecord: async (r) => { saved.push(r.id); },
    saveReport: async (r) => { savedReports.push(r.gameId); },
    loadCards: () => cards,
    saveCards: (_p, c) => { cards = c; },
  };
  const r = await syncAccount(d, 'خليل');
  assert.deepEqual(r, { uploaded: 1, downloaded: 1, cards: 1, unverified: 0 });
  assert.ok(server.items.get('g1')?.report, 'report travelled with the game');
  assert.equal(server.items.has('g3'), false, "another player's game stays on the device");
  assert.deepEqual(saved, ['g9']); assert.deepEqual(savedReports, ['g9']);
  assert.deepEqual(cards.map((c) => c.id).sort(), ['g1:3', 'z:1']);
});

/** A fake account server that behaves like ours: upserts by id, keeps a report, refuses unproved imports. */
function fakeAccount(verified: string[] = []) {
  const server = { items: new Map<string, any>(), cards: new Map<string, MistakeCard>(), verified, posts: 0 };
  const api = async <T,>(path: string, body?: any): Promise<T> => {
    if (path === '/api/me/external') return { accounts: server.verified.map((v) => ({ site: v.split(':')[0], username: v.split(':')[1], verifiedAt: 1 })) } as T;
    if (path === '/api/me/archive?index=1') return { items: [...server.items.values()].map((x) => ({ id: x.id, endedAt: x.endedAt, hasReport: !!x.report })) } as T;
    if (path.startsWith('/api/me/archive?ids=')) { const ids = path.split('=')[1]!.split(','); return { items: ids.map((i) => server.items.get(i)).filter(Boolean) } as T; }
    if (path === '/api/me/archive') {
      server.posts++;
      const rejected: string[] = [];
      for (const x of body.items) {
        const src = x.record.source;
        if (src && !server.verified.includes(`${src.site}:${src.username.toLowerCase()}`)) { rejected.push(x.id); continue; }
        const old = server.items.get(x.id);
        server.items.set(x.id, { ...x, ...(old?.report && !x.report ? { report: old.report } : {}) });
      }
      return { saved: body.items.length - rejected.length, rejected } as T;
    }
    if (path === '/api/me/cards' && !body) return { cards: [...server.cards.values()] } as T;
    if (path === '/api/me/cards') { server.posts++; for (const x of body.cards) server.cards.set(x.id, x.card); return {} as T; }
    throw new Error(path);
  };
  return { server, api };
}

function device(api: SyncDeps['api'], records: GameRecord[], reports: GameReport[], cards: MistakeCard[]) {
  const dev = { records: new Map(records.map((r) => [r.id, r])), reports: new Map(reports.map((r) => [r.gameId, r])), cards };
  const d: SyncDeps = {
    api,
    allRecords: async () => [...dev.records.values()],
    allReports: async () => [...dev.reports.values()],
    saveRecord: async (r) => { dev.records.set(r.id, r); },
    saveReport: async (r) => { dev.reports.set(r.gameId, r); },
    loadCards: () => dev.cards,
    saveCards: (_p, c) => { dev.cards = c; },
  };
  return { dev, d };
}

const imported = (id: string, site: 'lichess' | 'chesscom', username: string): GameRecord =>
  ({ ...rec(id, 'خليل', 'Sara', ['w']), source: { site, id, url: `https://x/${id}`, username } });

test('re-sync is idempotent: a second sync sends nothing and duplicates nothing', async () => {
  const { server, api } = fakeAccount();
  const { d, dev } = device(api, [rec('g1', 'خليل', 'x', ['w']), rec('g2', 'خليل', 'y', ['w'])], [{ gameId: 'g1' } as GameReport], [card('g1:3', 1, 5)]);
  const first = await syncAccount(d, 'خليل');
  assert.equal(first.uploaded, 2);
  const posts = server.posts;
  const second = await syncAccount(d, 'خليل');
  assert.deepEqual(second, { uploaded: 0, downloaded: 0, cards: 0, unverified: 0 });
  assert.equal(server.posts, posts, 'nothing was posted again');
  assert.equal(server.items.size, 2); assert.equal(dev.records.size, 2); assert.equal(server.cards.size, 1);
});

test('imported games join the account only once their outside account is proved', async () => {
  const { server, api } = fakeAccount();
  const local = [rec('g1', 'خليل', 'x', ['w']), imported('lichess:a', 'lichess', 'KhalilChess'), imported('chesscom:b', 'chesscom', 'KhalilC')];
  const { d } = device(api, local, [], []);
  const r1 = await syncAccount(d, 'خليل');
  assert.deepEqual([r1.uploaded, r1.unverified], [1, 2]);
  assert.deepEqual([...server.items.keys()], ['g1']);
  // Proved Lichess (any letter case): only that account's games go up.
  server.verified.push('lichess:khalilchess');
  const r2 = await syncAccount(d, 'خليل');
  assert.deepEqual([r2.uploaded, r2.unverified], [1, 1]);
  assert.ok(server.items.has('lichess:a')); assert.ok(!server.items.has('chesscom:b'));
  // The client thinks Chess.com is proved but the server disagrees: refused, counted, kept on the device.
  const lying = device(async <T,>(path: string, body?: any) => path === '/api/me/external'
    ? { accounts: [{ site: 'lichess', username: 'khalilchess', verifiedAt: 1 }, { site: 'chesscom', username: 'khalilc', verifiedAt: 1 }] } as T
    : api<T>(path, body), local, [], []);
  const r3 = await syncAccount(lying.d, 'خليل');
  assert.deepEqual([r3.uploaded, r3.unverified], [0, 1]);
  assert.ok(!server.items.has('chesscom:b'));
  assert.ok(lying.dev.records.has('chesscom:b'), 'the refused game stays on the device');
});

test('a stale device never makes the account lose games, reports or practice', async () => {
  const { server, api } = fakeAccount();
  // Device A plays, analyses and practises; everything goes up.
  const a = device(api, [rec('g1', 'خليل', 'x', ['w']), rec('g2', 'خليل', 'y', ['w'])], [{ gameId: 'g1' } as GameReport, { gameId: 'g2' } as GameReport], [card('g1:3', 4, 900), card('g2:7', 2, 500)]);
  await syncAccount(a.d, 'خليل');
  // Device B is old: same games without reports, the cards from before the practice, and nothing else.
  const b = device(api, [rec('g1', 'خليل', 'x', ['w'])], [], [card('g1:3', 1, 100)]);
  const r = await syncAccount(b.d, 'خليل');
  assert.equal(r.uploaded, 0, 'an older copy is never sent over a newer one');
  assert.equal(server.items.size, 2);
  assert.ok(server.items.get('g1').report && server.items.get('g2').report, 'reports kept');
  assert.equal(server.cards.get('g1:3')!.seen, 4, 'practice kept');
  assert.equal(server.cards.size, 2);
  // And B now has everything.
  assert.equal(b.dev.records.size, 2); assert.ok(b.dev.reports.has('g2'));
  assert.deepEqual(b.dev.cards.map((c) => [c.id, c.seen]).sort(), [['g1:3', 4], ['g2:7', 2]]);
});
