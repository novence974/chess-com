import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startServer } from './server.ts';
import { MemoryStore } from './store.ts';
import { Matchmaker, gapAfter } from './lobby.ts';
import { signToken, verifyToken } from './auth.ts';

let clock = 1_000_000;
const now = () => clock;
let srv: Awaited<ReturnType<typeof startServer>>;
const store = new MemoryStore();

before(async () => { srv = await startServer({ port: 0, secret: 'test-secret', store, now, matchEveryMs: 50 }); });
after(async () => { await srv.close(); });

/** A test client: sends JSON, waits for a message matching a predicate. */
async function client(name: string, token?: string) {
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
    ws,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: (pred: (m: any) => boolean, ms = 3000) => new Promise<any>((res, rej) => {
      const i = inbox.findIndex(pred);
      if (i >= 0) return res(inbox.splice(i, 1)[0]);
      const t = setTimeout(() => rej(new Error(`timeout waiting in ${name}`)), ms);
      waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
    }),
    close: () => ws.close(),
  };
  c.send({ t: 'hello', v: 2, name, ...(token ? { token } : {}) });
  const welcome = await c.next((m) => m.t === 'welcome');
  return { ...c, welcome };
}

const BLITZ = { initialMs: 180_000, incrementMs: 2_000 };

test('health endpoint', async () => {
  const r = await fetch(`http://localhost:${srv.port}/health`).then((x) => x.json());
  assert.equal(r.ok, true);
  assert.equal(r.protocol, 2);
});

test('guest identity survives a reconnect with its token; forged tokens are refused', async () => {
  const a = await client('سالم');
  const id = a.welcome.userId;
  a.close();
  const again = await client('سالم', a.welcome.token);
  assert.equal(again.welcome.userId, id);
  again.close();
  const forged = await client('x', `${id}.AAAA`);
  assert.notEqual(forged.welcome.userId, id);
  forged.close();
  assert.equal(verifyToken(signToken('abc', 's'), 's'), 'abc');
  assert.equal(verifyToken(signToken('abc', 's'), 'other'), null);
});

test('matchmaking pairs two seekers; the server enforces turns, legality and plies; mate ends a rated game and updates ratings', async () => {
  const a = await client('سارة'), b = await client('خالد');
  a.send({ t: 'seek', tc: BLITZ });
  b.send({ t: 'seek', tc: BLITZ });
  const sa = await a.next((m) => m.t === 'game-state');
  const sb = await b.next((m) => m.t === 'game-state');
  assert.equal(sa.gameId, sb.gameId);
  assert.equal(sa.rated, true);
  const gameId = sa.gameId;
  const white = sa.you === 'w' ? a : b, black = sa.you === 'w' ? b : a;

  // Black may not move first; illegal and out-of-order moves are refused.
  black.send({ t: 'move', gameId, uci: 'e7e5', ply: 0 });
  assert.equal((await black.next((m) => m.t === 'move-rejected')).reason, 'not-your-turn');
  white.send({ t: 'move', gameId, uci: 'e2e5', ply: 0 });
  assert.equal((await white.next((m) => m.t === 'move-rejected')).reason, 'illegal');
  white.send({ t: 'move', gameId, uci: 'e2e4', ply: 3 });
  assert.equal((await white.next((m) => m.t === 'move-rejected')).reason, 'wrong-ply');

  // Scholar's mate; both players receive every accepted move.
  const moves = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
  for (let i = 0; i < moves.length; i++) {
    clock += 2000;
    (i % 2 === 0 ? white : black).send({ t: 'move', gameId, uci: moves[i], ply: i });
    const ok = await black.next((m) => m.t === 'move-ok' && m.ply === i);
    await white.next((m) => m.t === 'move-ok' && m.ply === i);
    assert.equal(ok.uci, moves[i]);
  }
  const over = await white.next((m) => m.t === 'game-over');
  await black.next((m) => m.t === 'game-over');
  assert.equal(over.result, '1-0');
  assert.equal(over.reason, 'checkmate');
  assert.equal(over.ratings.w.before, 1500);
  assert.ok(over.ratings.w.after > 1500 && over.ratings.b.after < 1500);

  // Stored: the game with per-move server timestamps, and the rating history.
  const g = await fetch(`http://localhost:${srv.port}/api/games/${gameId}`).then((x) => x.json());
  assert.deepEqual(g.moves, moves);
  assert.equal(g.stamps.length, moves.length);
  const wid = sa.you === 'w' ? a.welcome.userId : b.welcome.userId;
  const hist = await store.ratingHistory(wid, 'blitz');
  assert.equal(hist.length, 1);
  a.close(); b.close();
});

test('invitation link game: casual, draw by agreement', async () => {
  const host = await client('المضيف'), guest = await client('الضيف');
  host.send({ t: 'create-invite', tc: { initialMs: 300_000, incrementMs: 0 }, color: 'w' });
  const { gameId } = await host.next((m) => m.t === 'invite');
  await host.next((m) => m.t === 'game-state' && m.status === 'waiting');
  guest.send({ t: 'join', gameId });
  const st = await guest.next((m) => m.t === 'game-state' && m.status === 'playing');
  assert.equal(st.you, 'b');
  assert.equal(st.rated, false);
  host.send({ t: 'move', gameId, uci: 'd2d4', ply: 0 });
  await guest.next((m) => m.t === 'move-ok');
  guest.send({ t: 'draw-offer', gameId });
  assert.equal((await host.next((m) => m.t === 'draw-offered')).by, 'b');
  host.send({ t: 'draw-accept', gameId });
  const over = await guest.next((m) => m.t === 'game-over');
  assert.equal(over.result, '1/2-1/2');
  assert.equal(over.reason, 'agreement');
  assert.equal(over.ratings, undefined, 'casual games are not rated');
  host.close(); guest.close();
});

test('the server clock decides: a flag falls on the server, not the client', async () => {
  const a = await client('أ'), b = await client('ب');
  a.send({ t: 'create-invite', tc: { initialMs: 60_000, incrementMs: 0 }, color: 'w' });
  const { gameId } = await a.next((m) => m.t === 'invite');
  b.send({ t: 'join', gameId });
  await b.next((m) => m.t === 'game-state' && m.status === 'playing');
  a.send({ t: 'move', gameId, uci: 'e2e4', ply: 0 });
  await b.next((m) => m.t === 'move-ok');
  // Black thinks for 61 seconds of server time, then tries to move.
  clock += 61_000;
  b.send({ t: 'move', gameId, uci: 'e7e5', ply: 1 });
  const over = await a.next((m) => m.t === 'game-over');
  assert.equal(over.result, '1-0');
  assert.equal(over.reason, 'timeout');
  a.close(); b.close();
});

test('malformed messages are answered with an error and never crash the server', async () => {
  const a = await client('م');
  a.ws.send('{"t":"move","gameId":"../../etc","uci":"x","ply":-1}');
  assert.equal((await a.next((m) => m.t === 'error')).code, 'bad-message');
  a.ws.send('not json');
  assert.equal((await a.next((m) => m.t === 'error')).code, 'bad-message');
  a.close();
});

test('matchmaker: close ratings first, the window widens with waiting', () => {
  const mm = new Matchmaker();
  const tc = BLITZ;
  mm.add({ userId: 'a', rating: 1500, tc, rated: true, since: 0 });
  mm.add({ userId: 'b', rating: 2100, tc, rated: true, since: 0 });
  assert.equal(mm.pairs(0).length, 0, '600 apart: not at first');
  assert.equal(mm.pairs(30_000).length, 1, 'after 30 s the window is wide enough');
  mm.add({ userId: 'c', rating: 1500, tc, rated: true, since: 0 });
  mm.add({ userId: 'd', rating: 1600, tc, rated: false, since: 0 });
  assert.equal(mm.pairs(0).length, 0, 'rated and casual pools are separate');
  mm.add({ userId: 'e', rating: 1550, tc, rated: true, since: 0 });
  assert.deepEqual(mm.pairs(0).map(([x, y]) => [x.userId, y.userId].sort()), [['c', 'e']]);
  assert.equal(gapAfter(0), 150);
  assert.equal(gapAfter(1e9), 700);
});
