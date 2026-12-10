/**
 * Accounts and server analysis, end to end over the real server: Supabase sign-in claims the
 * guest (same id and rating), device history moves into the account, and a finished game is
 * analysed by a UCI engine in a separate process.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { engineEvaluator } from '@arab-chess/analysis';
import { startServer } from './server.ts';
import { MemoryStore } from './store.ts';
import { SupabaseVerifier } from './supabase-auth.ts';
import { UciProcessEngine } from './uci-process.ts';
import { AnalysisQueue, spentFromStamps } from './analysis-queue.ts';

const SUPA = 'https://proj.supabase.co';
const JWT = 'jwt-secret';
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
function token(sub: string, email = 'p@example.com') {
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, aud: 'authenticated', iss: `${SUPA}/auth/v1`, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${data}.${createHmac('sha256', JWT).update(data).digest('base64url')}`;
}
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const store = new MemoryStore();
const engine = new UciProcessEngine({ path: process.execPath, args: ['--experimental-strip-types', '--no-warnings', fileURLToPath(new URL('./fixtures/fake-uci.ts', import.meta.url))] });
const analysis = new AnalysisQueue({ store, evaluator: engineEvaluator(engine, { movetimeMs: 20 }) });
let srv: Awaited<ReturnType<typeof startServer>>;
/** Stand-ins for lichess.org/api/account and the Chess.com player profile. */
let chesscomLocation = '';
const fetchExternal = (async (url: string, init?: RequestInit) => {
  if (url === 'https://lichess.org/api/account') {
    const auth = (init?.headers as Record<string, string>)?.authorization;
    return auth === 'Bearer good-lichess-token' ? Response.json({ id: 'khalilchess', username: 'KhalilChess' }) : new Response('', { status: 401 });
  }
  if (url === 'https://api.chess.com/pub/player/khalilc') return Response.json({ username: 'khalilc', location: chesscomLocation });
  return new Response('', { status: 404 });
}) as typeof fetch;
let base = '';

before(async () => {
  srv = await startServer({ port: 0, secret: 'test-secret', store, matchEveryMs: 50, auth: new SupabaseVerifier({ url: SUPA, jwtSecret: JWT }), analysis, fetchExternal });
  base = `http://localhost:${srv.port}`;
});
after(async () => { await srv.close(); engine.quit(); });

async function client(hello: Record<string, unknown>) {
  const ws = new WebSocket(`ws://localhost:${srv.port}/ws`);
  const inbox: any[] = [];
  const waiters: { pred: (m: any) => boolean; res: (m: any) => void }[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    const w = waiters.findIndex((x) => x.pred(m));
    if (w >= 0) waiters.splice(w, 1)[0]!.res(m); else inbox.push(m);
  });
  await new Promise((r) => ws.on('open', r));
  const c = {
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: (pred: (m: any) => boolean, ms = 4000) => new Promise<any>((res, rej) => {
      const i = inbox.findIndex(pred);
      if (i >= 0) return res(inbox.splice(i, 1)[0]);
      const t = setTimeout(() => rej(new Error('timeout')), ms);
      waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
    }),
    inbox,
    close: () => ws.close(),
  };
  c.send({ t: 'hello', v: 2, ...hello });
  return { ...c, welcome: await c.next((m) => m.t === 'welcome') };
}

test('first sign-in claims the guest: same id and rating; the guest token alone no longer opens it', async () => {
  const guest = await client({ name: 'خليل' });
  assert.equal(guest.welcome.account, undefined);
  const id = guest.welcome.userId;
  const u = (await store.getUser(id))!;
  u.ratings.blitz = { rating: 1720, rd: 80, vol: 0.06, games: 30 };
  await store.saveUser(u);
  guest.close();

  const signed = await client({ name: 'خليل', token: guest.welcome.token, auth: token(A) });
  assert.equal(signed.welcome.userId, id, 'guest claimed');
  assert.equal(signed.welcome.account, true);
  assert.equal(signed.welcome.ratings.blitz.rating, 1720);
  signed.close();

  // Another device signs in with the same account: same player, no guest token needed.
  const other = await client({ auth: token(A) });
  assert.equal(other.welcome.userId, id);
  other.close();

  // Signed out on the first device: its old token is a credential for an account now, so refused.
  const out = await client({ token: guest.welcome.token, name: 'خليل' });
  assert.notEqual(out.welcome.userId, id);
  assert.equal(out.welcome.account, undefined);
  out.close();

  // A bad or expired sign-in is reported, and the player continues as a guest.
  const bad = await client({ auth: `${token(A)}x` });
  assert.notEqual(bad.welcome.userId, id);
  assert.ok(bad.inbox.some((m) => m.t === 'error' && m.code === 'bad-auth'));
  bad.close();
});

test('a new identity with no guest gets a fresh account named from the email', async () => {
  const c = await client({ auth: token(B, 'sara.k@example.com') });
  assert.equal(c.welcome.account, true);
  assert.equal(c.welcome.name, 'sara.k');
  c.close();
});

test('device history moves into the account over HTTP (archive and mistake cards)', async () => {
  const H = { authorization: `Bearer ${token(A)}`, 'content-type': 'application/json' };
  assert.equal((await fetch(`${base}/api/me`)).status, 401);
  assert.equal((await fetch(`${base}/api/me`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  const me = await fetch(`${base}/api/me`, { headers: H }).then((r) => r.json());
  assert.equal(me.kind, 'account');

  const items = [
    { id: 'g-1', endedAt: 1000, record: { id: 'g-1', moves: ['e2e4'] }, report: { gameId: 'g-1' } },
    { id: 'g-2', endedAt: 2000, record: { id: 'g-2', moves: ['d2d4'] } },
  ];
  const put = await fetch(`${base}/api/me/archive`, { method: 'POST', headers: H, body: JSON.stringify({ items }) });
  assert.equal(put.status, 200);
  const got = await fetch(`${base}/api/me/archive`, { headers: H }).then((r) => r.json());
  assert.deepEqual(got.items.map((x: any) => x.id), ['g-2', 'g-1']);
  assert.deepEqual(got.items[1].report, { gameId: 'g-1' });
  const index = await fetch(`${base}/api/me/archive?index=1`, { headers: H }).then((r) => r.json());
  assert.deepEqual(index.items, [{ id: 'g-2', endedAt: 2000, hasReport: false }, { id: 'g-1', endedAt: 1000, hasReport: true }]);
  const some = await fetch(`${base}/api/me/archive?ids=g-1`, { headers: H }).then((r) => r.json());
  assert.deepEqual(some.items.map((x: any) => x.id), ['g-1']);

  // Validation: bad ids, too many items, non-JSON, oversized bodies.
  assert.equal((await fetch(`${base}/api/me/archive`, { method: 'POST', headers: H, body: JSON.stringify({ items: [{ id: 'bad id!', endedAt: 1, record: {} }] }) })).status, 400);
  assert.equal((await fetch(`${base}/api/me/archive`, { method: 'POST', headers: H, body: JSON.stringify({ items: Array.from({ length: 101 }, (_, i) => ({ id: `x${i}`, endedAt: 1, record: {} })) }) })).status, 400);
  assert.equal((await fetch(`${base}/api/me/archive`, { method: 'POST', headers: H, body: '{nope' })).status, 400);
  assert.equal((await fetch(`${base}/api/me/cards`, { method: 'POST', headers: H, body: JSON.stringify({ cards: [], pad: 'x'.repeat(1_100_000) }) })).status, 413);

  const card = { id: 'g-1:5', gameId: 'g-1', ply: 5, fen: 'x', moves: ['e2e4'], box: 2, due: 5000, seen: 1 };
  assert.equal((await fetch(`${base}/api/me/cards`, { method: 'POST', headers: H, body: JSON.stringify({ cards: [{ id: card.id, card }] }) })).status, 200);
  assert.deepEqual(await fetch(`${base}/api/me/cards`, { headers: H }).then((r) => r.json()), { cards: [card] });

  // Another account sees none of it.
  const other = await fetch(`${base}/api/me/archive`, { headers: { authorization: `Bearer ${token(B)}` } }).then((r) => r.json());
  assert.deepEqual(other.items, []);

  // Browsers on another origin may call it (preflight).
  const pre = await fetch(`${base}/api/me/archive`, { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers') ?? '', /authorization/);
});

test('imported games join the account only from proven accounts; they never touch ratings', async () => {
  const H = { authorization: `Bearer ${token(A)}`, 'content-type': 'application/json' };
  const post = (path: string, body: unknown, h: Record<string, string> = H) => fetch(`${base}${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const imported = (site: string, username: string, id: string) => ({ id, endedAt: 5000, record: { id, moves: ['e2e4'], source: { site, id, url: 'x', username } } });
  const before = structuredClone((await store.getUserByAuth(A))!.ratings);

  // Not proved yet: imported games are refused (others in the same batch are kept).
  let r = await post('/api/me/archive', { items: [imported('lichess', 'KhalilChess', 'lichess:1'), { id: 'local-9', endedAt: 1, record: { id: 'local-9' } }] }).then((x) => x.json());
  assert.deepEqual(r, { saved: 1, rejected: ['lichess:1'] });

  // Lichess: proved by a sign-in token; a bad token proves nothing.
  assert.equal((await post('/api/me/external/lichess', { token: 'bad' })).status, 403);
  assert.equal((await post('/api/me/external/lichess', { token: 'good-lichess-token' })).status, 200);
  // Chess.com: a code on the profile; refused until it is there.
  const { code } = await post('/api/me/external/chesscom/code', { username: 'KhalilC' }).then((x) => x.json());
  assert.match(code, /^arab-/);
  assert.equal((await post('/api/me/external/chesscom/verify', { username: 'KhalilC' })).status, 409);
  chesscomLocation = `Riyadh ${code}`;
  assert.equal((await post('/api/me/external/chesscom/verify', { username: 'KhalilC' })).status, 200);
  const ext = await fetch(`${base}/api/me/external`, { headers: H }).then((x) => x.json());
  assert.deepEqual(ext.accounts.map((a: any) => `${a.site}:${a.username}`).sort(), ['chesscom:khalilc', 'lichess:khalilchess']);
  // Another player cannot take a proved account, even with the token.
  assert.equal((await post('/api/me/external/lichess', { token: 'good-lichess-token' }, { authorization: `Bearer ${token(B)}`, 'content-type': 'application/json' })).status, 409);

  // Now the imported games are accepted; someone else's username still is not.
  r = await post('/api/me/archive', { items: [imported('lichess', 'khalilchess', 'lichess:1'), imported('chesscom', 'KhalilC', 'chesscom:1'), imported('chesscom', 'magnus', 'chesscom:2')] }).then((x) => x.json());
  assert.deepEqual(r, { saved: 2, rejected: ['chesscom:2'] });
  // Sending the same games again does not duplicate them.
  await post('/api/me/archive', { items: [imported('lichess', 'khalilchess', 'lichess:1')] });
  const ids = (await fetch(`${base}/api/me/archive?index=1`, { headers: H }).then((x) => x.json())).items.map((x: any) => x.id);
  assert.equal(ids.filter((i: string) => i === 'lichess:1').length, 1);

  // Imported games are not games of our server: no rating moved, no rating history, not on the leaderboard.
  assert.deepEqual((await store.getUserByAuth(A))!.ratings, before);
  assert.deepEqual(await store.ratingHistory((await store.getUserByAuth(A))!.id, 'blitz'), []);
  assert.equal(await store.getGame('lichess:1'), null);
});

test('a finished game is analysed on the server by the UCI engine, and only after it ends', async () => {
  const w = await client({ name: 'أبيض' }), b = await client({ name: 'أسود' });
  w.send({ t: 'create-invite', tc: { initialMs: 180000, incrementMs: 0 }, color: 'w' });
  const inv = await w.next((m) => m.t === 'invite');
  b.send({ t: 'join', gameId: inv.gameId });
  await w.next((m) => m.t === 'game-state' && m.status === 'playing');
  const plies = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  for (const [i, uci] of plies.entries()) {
    (i % 2 ? b : w).send({ t: 'move', gameId: inv.gameId, uci, ply: i });
    await w.next((m) => m.t === 'move-ok' && m.ply === i);
    if (i < 3) assert.equal(analysis.status(inv.gameId), null, 'nothing is analysed during the game');
  }
  await w.next((m) => m.t === 'game-over');
  await new Promise((r) => setTimeout(r, 50));
  await analysis.idle();
  const r = await fetch(`${base}/api/games/${inv.gameId}/analysis`);
  assert.equal(r.status, 200);
  const a = await r.json();
  assert.deepEqual(a.engine, { name: 'FakeFish', version: '1.0' });
  // The result is tied to the engine build and to the budget it was given and actually used.
  assert.equal(a.settings.movetimeMs, 20); assert.equal(a.settings.multiPv, 2);
  // The final mate position is terminal: it is scored without a search, so four of five positions reach the engine.
  assert.equal(a.settings.budget.positions, 4, 'four searched positions');
  assert.equal(a.settings.budget.depthMin, 3); assert.equal(a.settings.budget.depthAvg, 3);
  assert.ok(a.settings.budget.elapsedMs >= 0);
  assert.equal(a.analyzerVersion, a.report.meta.analyzer);
  assert.equal(a.report.moves.length, 4);
  assert.equal(a.report.moves[2].uci, 'g2g4');
  assert.notEqual(a.report.moves[2].grade, 'best', 'g4?? allows mate in one');
  assert.equal((await fetch(`${base}/api/games/zzzzzz/analysis`)).status, 404);
  const health = await fetch(`${base}/health`).then((x) => x.json());
  assert.deepEqual(health.analysis.engine, { name: 'FakeFish', version: '1.0' });
  assert.equal(health.accounts, true);
  w.close(); b.close();
});

test('thinking time per ply comes from the server stamps', () => {
  assert.deepEqual(spentFromStamps({ startedAt: 100, stamps: [{ at: 150, clockMs: 0 }, { at: 400, clockMs: 0 }, { at: 1400, clockMs: 0 }] }), [50, 250, 1000]);
});
