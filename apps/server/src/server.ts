/**
 * The شطرنج العرب game server: HTTP for health and public data, WebSocket for live play.
 *
 *   GET /health                      liveness
 *   GET /api/leaderboard/:category   top rated players (established ratings only)
 *   GET /api/games/:id               a finished game (moves with server timestamps)
 *   WS  /ws                          protocol v2 (@arab-chess/protocol)
 *
 * Everything a client sends is validated; the server decides legality, time and results.
 */
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { START_FEN } from '@arab-chess/chess-core';
import { parseClientMessage, PROTOCOL_VERSION, type ClientMessage, type Color, type GameOver, type ServerMessage } from '@arab-chess/protocol';
import { DEFAULT_RATING, isProvisional, rateGame, type Category } from '@arab-chess/rating';
import { newId, signToken, verifyToken } from './auth.ts';
import { Matchmaker } from './lobby.ts';
import { GameRoom, type Seat } from './room.ts';
import type { Store, UserRecord } from './store.ts';

export interface ServerOptions {
  port: number;
  /** HMAC secret for guest tokens. Required in production. */
  secret: string;
  store: Store;
  now?: () => number;
  /** How often the matchmaker runs, ms. */
  matchEveryMs?: number;
  /** Allowed browser origins for WebSocket connections (empty = any, for development). */
  origins?: string[];
}

interface Conn { ws: WebSocket; user: UserRecord | null; alive: boolean }

const CATEGORIES: Category[] = ['bullet', 'blitz', 'rapid', 'classical'];

export async function startServer(o: ServerOptions) {
  const now = o.now ?? (() => Date.now());
  const store = o.store;
  const rooms = new Map<string, GameRoom>();
  const conns = new Set<Conn>();
  const mm = new Matchmaker();

  const send = (c: Conn, m: ServerMessage) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); };
  const connsOf = (userId: string) => [...conns].filter((c) => c.user?.id === userId);
  const sendUser = (userId: string, m: ServerMessage) => { for (const c of connsOf(userId)) send(c, m); };
  /** Who receives a room's messages: its two players (spectating comes with track 3.8). */
  const audience = (r: GameRoom) => [r.white?.id, r.black?.id].filter((x): x is string => !!x);

  const seatOf = (u: UserRecord, cat: Category): Seat => ({ id: u.id, name: u.name, rating: u.ratings[cat] ?? DEFAULT_RATING });

  const hooks = {
    now,
    broadcast(r: GameRoom, m: ServerMessage) { for (const id of audience(r)) sendUser(id, m); },
    /** Persist the game (original data) first, then the derived rating updates that point at it. */
    async finished(r: GameRoom, over: GameOver): Promise<GameOver> {
      let final = over;
      let rated: (() => Promise<void>) | null = null;
      if (r.rated && over.result !== '*' && r.white && r.black) {
        const [wu, bu] = await Promise.all([store.getUser(r.white.id), store.getUser(r.black.id)]);
        if (wu && bu) {
          const wb = wu.ratings[r.category] ?? DEFAULT_RATING, bb = bu.ratings[r.category] ?? DEFAULT_RATING;
          const score = over.result === '1-0' ? 1 : over.result === '0-1' ? 0 : 0.5;
          const at = now();
          const n = rateGame(wb, bb, score, at);
          wu.ratings[r.category] = n.white; bu.ratings[r.category] = n.black;
          final = { ...over, ratings: { w: { before: Math.round(wb.rating), after: Math.round(n.white.rating) }, b: { before: Math.round(bb.rating), after: Math.round(n.black.rating) } } };
          rated = async () => {
            await Promise.all([store.saveUser(wu), store.saveUser(bu)]);
            await store.addRatingChange({ userId: wu.id, gameId: r.id, category: r.category, before: wb.rating, after: n.white.rating, rd: n.white.rd, at });
            await store.addRatingChange({ userId: bu.id, gameId: r.id, category: r.category, before: bb.rating, after: n.black.rating, rd: n.black.rd, at });
          };
        }
      }
      if (r.white && r.black) {
        await store.saveGame({
          id: r.id, white: { id: r.white.id, name: r.white.name }, black: { id: r.black.id, name: r.black.name },
          tc: r.tc, category: r.category, rated: r.rated, startFen: START_FEN, moves: r.moves, stamps: r.stamps,
          startedAt: r.startedAt, endedAt: now(), over: final,
        });
      }
      await rated?.();
      // Finished rooms stay readable for a minute (late reconnects), then go.
      setTimeout(() => { rooms.delete(r.id); r.dispose(); }, 60_000).unref?.();
      return final;
    },
  };

  const newRoom = (tc: GameRoom['tc'], rated: boolean) => {
    const r = new GameRoom({ id: newId(6), tc, rated, hooks });
    rooms.set(r.id, r);
    return r;
  };

  const startPaired = async (aId: string, bId: string, tc: GameRoom['tc'], rated: boolean) => {
    const [a, b] = await Promise.all([store.getUser(aId), store.getUser(bId)]);
    if (!a || !b) return;
    const r = newRoom(tc, rated);
    const aWhite = Math.random() < 0.5;
    r.sit('w', seatOf(aWhite ? a : b, r.category));
    r.sit('b', seatOf(aWhite ? b : a, r.category));
    for (const u of [a, b]) sendUser(u.id, r.state(u.id));
  };

  const welcome = (c: Conn, u: UserRecord) => {
    const ratings: Extract<ServerMessage, { t: 'welcome' }>['ratings'] = {};
    for (const cat of CATEGORIES) { const r = u.ratings[cat]; if (r) ratings[cat] = { rating: Math.round(r.rating), provisional: isProvisional(r) }; }
    send(c, { t: 'welcome', v: PROTOCOL_VERSION, userId: u.id, token: signToken(u.id, o.secret), name: u.name, ratings });
    // Back in any game still running.
    for (const r of rooms.values()) if (r.colorOf(u.id) && r.status !== 'over') send(c, r.state(u.id));
  };

  async function handle(c: Conn, m: ClientMessage): Promise<void> {
    if (m.t === 'ping') { send(c, { t: 'pong', at: m.at, serverAt: now() }); return; }
    if (m.t === 'hello') {
      let u: UserRecord | null = null;
      const id = m.token ? verifyToken(m.token, o.secret) : null;
      if (id) u = await store.getUser(id);
      if (!u) {
        u = { id: newId(), name: m.name || `ضيف ${Math.floor(1000 + Math.random() * 9000)}`, createdAt: now(), kind: 'guest', ratings: {} };
        await store.saveUser(u);
      } else if (m.name && m.name !== u.name) { u.name = m.name; await store.saveUser(u); }
      c.user = u;
      welcome(c, u);
      return;
    }
    const u = c.user;
    if (!u) { send(c, { t: 'error', code: 'hello-first', message: 'Send hello first' }); return; }
    switch (m.t) {
      case 'seek': {
        const fresh = await store.getUser(u.id) ?? u;
        const cat = new GameRoom({ id: 'probe', tc: m.tc, rated: m.rated, hooks }).category;
        mm.add({ userId: u.id, rating: (fresh.ratings[cat] ?? DEFAULT_RATING).rating, tc: m.tc, rated: m.rated, since: now() });
        send(c, { t: 'seeking', tc: m.tc, rated: m.rated });
        matchNow();
        return;
      }
      case 'cancel-seek': mm.remove(u.id); return;
      case 'create-invite': {
        const r = newRoom(m.tc, false);
        const color: Color = m.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : m.color;
        r.sit(color, seatOf(u, r.category));
        send(c, { t: 'invite', gameId: r.id });
        send(c, r.state(u.id));
        return;
      }
      case 'join': {
        const r = rooms.get(m.gameId);
        if (!r) {
          const g = await store.getGame(m.gameId);
          if (!g) { send(c, { t: 'error', code: 'no-game', message: 'Game not found' }); return; }
          send(c, { t: 'game-state', gameId: g.id, startFen: g.startFen, moves: g.moves, white: { id: g.white.id, name: g.white.name, rating: 0, provisional: true }, black: { id: g.black.id, name: g.black.name, rating: 0, provisional: true }, tc: g.tc, rated: g.rated, clocks: { whiteMs: 0, blackMs: 0, running: null, serverAt: now() }, status: 'over', you: g.white.id === u.id ? 'w' : g.black.id === u.id ? 'b' : null, over: g.over });
          return;
        }
        if (r.status === 'waiting' && !r.colorOf(u.id)) {
          const free: Color = r.white ? 'b' : 'w';
          r.sit(free, seatOf(u, r.category));
          for (const id of audience(r)) sendUser(id, r.state(id));
          return;
        }
        send(c, r.state(u.id));
        return;
      }
      case 'move': {
        const r = rooms.get(m.gameId);
        const why = r ? r.move(u.id, m.uci, m.ply) : 'no-game';
        if (why) send(c, { t: 'move-rejected', gameId: m.gameId, ply: m.ply, reason: why });
        return;
      }
      case 'resign': rooms.get(m.gameId)?.resign(u.id); return;
      case 'draw-offer': rooms.get(m.gameId)?.offerDraw(u.id); return;
      case 'draw-accept': rooms.get(m.gameId)?.acceptDraw(u.id); return;
      case 'draw-decline': rooms.get(m.gameId)?.declineDraw(u.id); return;
    }
  }

  function matchNow(): void {
    for (const [a, b] of mm.pairs(now())) void startPaired(a.userId, b.userId, a.tc, a.rated);
  }
  const matchTimer = setInterval(matchNow, o.matchEveryMs ?? 1000);

  const json = (res: ServerResponse, code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(body));
  };
  const http = createHttp(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true, protocol: PROTOCOL_VERSION, rooms: rooms.size, seeking: mm.size, connections: conns.size });
      const lb = /^\/api\/leaderboard\/(bullet|blitz|rapid|classical)$/.exec(url.pathname);
      if (lb) return json(res, 200, await store.leaderboard(lb[1] as Category, 50));
      const gm = /^\/api\/games\/([A-Za-z0-9_-]{4,40})$/.exec(url.pathname);
      if (gm) { const g = await store.getGame(gm[1]!); return g ? json(res, 200, g) : json(res, 404, { error: 'not found' }); }
      json(res, 404, { error: 'not found' });
    } catch { json(res, 500, { error: 'server error' }); }
  });

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 8 * 1024 });
  wss.on('connection', (ws, req) => {
    if (o.origins?.length && !o.origins.includes(req.headers.origin ?? '')) { ws.close(1008, 'origin'); return; }
    const c: Conn = { ws, user: null, alive: true };
    conns.add(c);
    let budget = 30; // messages per second, refilled below: a simple flood guard
    const refill = setInterval(() => { budget = 30; }, 1000);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', (data) => {
      if (--budget < 0) { send(c, { t: 'error', code: 'rate', message: 'Too many messages' }); return; }
      const m = parseClientMessage(String(data));
      if (!m) { send(c, { t: 'error', code: 'bad-message', message: 'Malformed message' }); return; }
      handle(c, m).catch(() => send(c, { t: 'error', code: 'server', message: 'Server error' }));
    });
    ws.on('close', () => {
      clearInterval(refill);
      conns.delete(c);
      if (c.user && !connsOf(c.user.id).length) mm.remove(c.user.id);
    });
  });
  // Drop connections that stopped answering pings.
  const heartbeat = setInterval(() => {
    for (const c of conns) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); }
  }, 30_000);

  await new Promise<void>((res) => http.listen(o.port, res));
  const address = http.address();
  return {
    port: typeof address === 'object' && address ? address.port : o.port,
    rooms,
    async close() {
      clearInterval(matchTimer); clearInterval(heartbeat);
      for (const r of rooms.values()) r.dispose();
      for (const c of conns) c.ws.terminate();
      await new Promise<void>((res) => wss.close(() => http.close(() => res())));
    },
  };
}
