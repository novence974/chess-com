/**
 * The شطرنج العرب game server: HTTP for health and public data, WebSocket for live play.
 *
 *   GET /health                      liveness
 *   GET /api/leaderboard/:category   top rated players (established ratings only)
 *   GET /api/games/:id               a finished game (moves with server timestamps)
 *   GET /api/games/:id/analysis      its server analysis (Stockfish), or its place in the queue
 *   GET /api/me                      the signed-in player            (Authorization: Bearer <Supabase token>)
 *   GET|POST /api/me/archive         device games kept in the account
 *   GET|POST /api/me/cards           mistake-memory cards kept in the account
 *   GET  /api/me/external            accounts on Lichess / Chess.com the player has proved are theirs
 *   POST /api/me/external/lichess    prove with a Lichess sign-in token (used once, never stored)
 *   POST /api/me/external/chesscom/code|verify   prove with a code placed on the Chess.com profile
 *   WS  /ws                          protocol v2 (@arab-chess/protocol)
 *
 * Everything a client sends is validated; the server decides legality, time and results.
 */
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { START_FEN } from '@arab-chess/chess-core';
import { parseClientMessage, PROTOCOL_VERSION, type ClientMessage, type Color, type GameOver, type ServerMessage } from '@arab-chess/protocol';
import { DEFAULT_RATING, isProvisional, rateGame, type Category } from '@arab-chess/rating';
import { createHmac } from 'node:crypto';
import { newId, signToken, verifyToken } from './auth.ts';
import { Matchmaker } from './lobby.ts';
import { GameRoom, type Seat } from './room.ts';
import type { ArchiveItem, CardItem, ExternalAccount, Store, UserRecord } from './store.ts';
import type { AuthIdentity, SupabaseVerifier } from './supabase-auth.ts';
import type { AnalysisQueue } from './analysis-queue.ts';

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
  /** Supabase Auth: when set, players can sign in and keep their history in an account. */
  auth?: SupabaseVerifier;
  /** Post-game analysis worker (Stockfish); finished games are queued to it. */
  analysis?: AnalysisQueue;
  /** For proving ownership of Lichess / Chess.com accounts (tests replace it). */
  fetchExternal?: typeof fetch;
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
      if (r.white && r.black && r.moves.length) o.analysis?.enqueue(r.id);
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
    send(c, { t: 'welcome', v: PROTOCOL_VERSION, userId: u.id, token: signToken(u.id, o.secret), name: u.name, ratings, ...(u.kind === 'account' ? { account: true } : {}) });
    // Back in any game still running.
    for (const r of rooms.values()) if (r.colorOf(u.id) && r.status !== 'over') send(c, r.state(u.id));
  };

  /**
   * The player of a signed-in identity. First sign-in on a device that played as a guest claims
   * that guest (same id: ratings and games stay); otherwise a new account player is created.
   */
  async function accountFor(who: AuthIdentity, guestId: string | null, name?: string): Promise<UserRecord | null> {
    const existing = await store.getUserByAuth(who.sub);
    if (existing) return existing;
    if (guestId) {
      const g = await store.getUser(guestId);
      if (g?.kind === 'guest' && await store.linkAuth(g.id, who.sub)) return store.getUser(g.id);
    }
    const fresh: UserRecord = { id: newId(), name: name || who.email?.split('@')[0]?.slice(0, 40) || 'لاعب', createdAt: now(), kind: 'guest', ratings: {} };
    await store.saveUser(fresh);
    if (await store.linkAuth(fresh.id, who.sub)) return store.getUser(fresh.id);
    return store.getUserByAuth(who.sub); // signed in twice at once: the other request won
  }

  async function handle(c: Conn, m: ClientMessage): Promise<void> {
    if (m.t === 'ping') { send(c, { t: 'pong', at: m.at, serverAt: now() }); return; }
    if (m.t === 'hello') {
      const guestId = m.token ? verifyToken(m.token, o.secret) : null;
      let u: UserRecord | null = null;
      if (m.auth && o.auth?.enabled) {
        const who = await o.auth.verify(m.auth);
        if (who) u = await accountFor(who, guestId, m.name);
        else send(c, { t: 'error', code: 'bad-auth', message: 'Sign-in expired' });
      }
      if (!u && guestId) {
        u = await store.getUser(guestId);
        // A guest token of a player who has since signed up is no longer enough: sign in.
        if (u?.kind === 'account') u = null;
      }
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

  const corsOrigin = (req: IncomingMessage) => {
    const origin = req.headers.origin ?? '';
    return !o.origins?.length ? '*' : o.origins.includes(origin) ? origin : o.origins[0]!;
  };
  const json = (req: IncomingMessage, res: ServerResponse, code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': corsOrigin(req), vary: 'origin' });
    res.end(JSON.stringify(body));
  };
  const readJson = (req: IncomingMessage, max: number) => new Promise<unknown>((resolve, reject) => {
    let size = 0; const parts: Buffer[] = [];
    // Past the limit the rest is read and dropped (so the client gets its 413), up to a hard cap.
    req.on('data', (d: Buffer) => { size += d.length; if (size <= max) parts.push(d); else if (size > max * 4) req.destroy(); });
    req.on('end', () => {
      if (size > max) return reject(new Error('too-large'));
      try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { reject(new Error('bad-json')); }
    });
    req.on('error', reject);
  });
  /** The signed-in player of a request: Supabase token in Authorization, guest token in X-Arab-Token. */
  const me = async (req: IncomingMessage): Promise<UserRecord | null> => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!bearer || !o.auth?.enabled) return null;
    const who = await o.auth.verify(bearer);
    if (!who) return null;
    const guest = req.headers['x-arab-token'];
    return accountFor(who, typeof guest === 'string' ? verifyToken(guest, o.secret) : null);
  };
  const ext = async (u: string, init: RequestInit) => { try { return await (o.fetchExternal ?? fetch)(u, init); } catch { return null; } };
  /** The code a player places on their Chess.com profile: derived, so nothing is stored until proved. */
  const chesscomCode = (playerId: string, username: string) => `arab-${createHmac('sha256', o.secret).update(`chesscom:${playerId}:${username}`).digest('base64url').slice(0, 8)}`;
  const ITEM_ID = /^[A-Za-z0-9_:.-]{1,80}$/;
  const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
  const archiveItems = (b: unknown): ArchiveItem[] | null => {
    if (!isObj(b) || !Array.isArray(b.items) || b.items.length > 100) return null;
    const out: ArchiveItem[] = [];
    for (const x of b.items) {
      if (!isObj(x) || typeof x.id !== 'string' || !ITEM_ID.test(x.id) || typeof x.endedAt !== 'number' || !Number.isFinite(x.endedAt) || !isObj(x.record)) return null;
      if (x.report !== undefined && !isObj(x.report)) return null;
      out.push({ id: x.id, endedAt: x.endedAt, record: x.record, ...(x.report !== undefined ? { report: x.report } : {}) });
    }
    return out;
  };
  const cardItems = (b: unknown): CardItem[] | null => {
    if (!isObj(b) || !Array.isArray(b.cards) || b.cards.length > 500) return null;
    const out: CardItem[] = [];
    for (const x of b.cards) {
      if (!isObj(x) || typeof x.id !== 'string' || !ITEM_ID.test(x.id) || !isObj(x.card)) return null;
      const box = Number(x.card.box ?? 1), due = Number(x.card.due ?? 0);
      if (!Number.isInteger(box) || box < 0 || box > 20 || !Number.isFinite(due)) return null;
      out.push({ id: x.id, box, due, card: x.card });
    }
    return out;
  };

  const http = createHttp(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': corsOrigin(req), vary: 'origin',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type, x-arab-token',
        'access-control-max-age': '86400',
      });
      res.end(); return;
    }
    try {
      if (url.pathname === '/health') return json(req, res, 200, { ok: true, protocol: PROTOCOL_VERSION, rooms: rooms.size, seeking: mm.size, connections: conns.size, accounts: !!o.auth?.enabled, analysis: o.analysis ? { engine: o.analysis.engine, queued: o.analysis.size } : null });
      const lb = /^\/api\/leaderboard\/(bullet|blitz|rapid|classical)$/.exec(url.pathname);
      if (lb) return json(req, res, 200, await store.leaderboard(lb[1] as Category, 50));
      const ga = /^\/api\/games\/([A-Za-z0-9_-]{4,40})\/analysis$/.exec(url.pathname);
      if (ga) {
        const a = await store.getAnalysis(ga[1]!);
        if (a) return json(req, res, 200, a);
        const st = o.analysis?.status(ga[1]!);
        return st ? json(req, res, 202, { status: st }) : json(req, res, 404, { error: 'not found' });
      }
      const gm = /^\/api\/games\/([A-Za-z0-9_-]{4,40})$/.exec(url.pathname);
      if (gm) { const g = await store.getGame(gm[1]!); return g ? json(req, res, 200, g) : json(req, res, 404, { error: 'not found' }); }
      if (url.pathname.startsWith('/api/me')) {
        const u = await me(req);
        if (!u) return json(req, res, 401, { error: 'sign in' });
        if (url.pathname === '/api/me' && req.method === 'GET') return json(req, res, 200, { id: u.id, name: u.name, kind: u.kind });
        if (url.pathname === '/api/me/archive') {
          if (req.method === 'GET') {
            const items = await store.getArchive(u.id);
            // ?index=1: what is stored, without the bodies (devices compare before transferring).
            if (url.searchParams.get('index')) return json(req, res, 200, { items: items.map((x) => ({ id: x.id, endedAt: x.endedAt, hasReport: x.report !== undefined })) });
            const only = url.searchParams.get('ids')?.split(',').filter(Boolean);
            return json(req, res, 200, { items: only ? items.filter((x) => only.includes(x.id)) : items });
          }
          if (req.method === 'POST') {
            const items = archiveItems(await readJson(req, 4 * 1024 * 1024));
            if (!items) return json(req, res, 400, { error: 'bad items' });
            // Imported games join the account only from accounts elsewhere the player has proved are theirs.
            const mine = new Set((await store.listExternal(u.id)).map((x) => `${x.site}:${x.username}`));
            const ok: ArchiveItem[] = [], rejected: string[] = [];
            for (const x of items) {
              const src = (x.record as { source?: { site?: unknown; username?: unknown } }).source;
              if (src && !(typeof src.site === 'string' && typeof src.username === 'string' && mine.has(`${src.site}:${src.username.toLowerCase()}`))) rejected.push(x.id);
              else ok.push(x);
            }
            if (ok.length) await store.putArchive(u.id, ok);
            return json(req, res, 200, { saved: ok.length, rejected });
          }
        }
        if (url.pathname === '/api/me/external' && req.method === 'GET') return json(req, res, 200, { accounts: await store.listExternal(u.id) });
        if (url.pathname.startsWith('/api/me/external/') && req.method === 'POST') {
          const b = await readJson(req, 8 * 1024) as Record<string, unknown>;
          const prove = async (a: ExternalAccount) => (await store.addExternal(u.id, a))
            ? json(req, res, 200, { account: { ...a, username: a.username.toLowerCase() } })
            : json(req, res, 409, { error: 'owned by another player' });
          if (url.pathname === '/api/me/external/lichess') {
            if (typeof b?.token !== 'string' || b.token.length > 200) return json(req, res, 400, { error: 'token' });
            const r = await ext('https://lichess.org/api/account', { headers: { authorization: `Bearer ${b.token}` } });
            if (!r?.ok) return json(req, res, 403, { error: 'lichess refused the token' });
            const acc = await r.json() as { username?: string };
            if (!acc.username) return json(req, res, 403, { error: 'no username' });
            return prove({ site: 'lichess', username: acc.username, verifiedAt: now() });
          }
          const name = typeof b?.username === 'string' && /^[A-Za-z0-9_-]{2,30}$/.test(b.username) ? b.username.toLowerCase() : null;
          if (!name) return json(req, res, 400, { error: 'username' });
          const code = chesscomCode(u.id, name);
          if (url.pathname === '/api/me/external/chesscom/code') return json(req, res, 200, { code });
          if (url.pathname === '/api/me/external/chesscom/verify') {
            const r = await ext(`https://api.chess.com/pub/player/${encodeURIComponent(name)}`, { headers: { accept: 'application/json', 'user-agent': 'arab-chess-server (account verification)' } });
            if (!r) return json(req, res, 502, { error: 'chess.com unreachable' });
            if (r.status === 404) return json(req, res, 404, { error: 'no such player' });
            if (!r.ok) return json(req, res, 502, { error: `chess.com ${r.status}` });
            const p = await r.json() as { location?: string; name?: string };
            if (![p.location, p.name].some((f) => typeof f === 'string' && f.includes(code))) return json(req, res, 409, { error: 'code not found', code });
            return prove({ site: 'chesscom', username: name, verifiedAt: now() });
          }
        }
        if (url.pathname === '/api/me/cards') {
          if (req.method === 'GET') return json(req, res, 200, { cards: (await store.getCards(u.id)).map((c) => c.card) });
          if (req.method === 'POST') {
            const cards = cardItems(await readJson(req, 1024 * 1024));
            if (!cards) return json(req, res, 400, { error: 'bad cards' });
            await store.putCards(u.id, cards);
            return json(req, res, 200, { saved: cards.length });
          }
        }
      }
      json(req, res, 404, { error: 'not found' });
    } catch (e) {
      const m = (e as Error).message;
      if (m === 'too-large') json(req, res, 413, { error: 'too large' });
      else if (m === 'bad-json') json(req, res, 400, { error: 'bad json' });
      else json(req, res, 500, { error: 'server error' });
    }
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
      o.analysis?.stop();
      for (const r of rooms.values()) r.dispose();
      for (const c of conns) c.ws.terminate();
      await new Promise<void>((res) => wss.close(() => http.close(() => res())));
    },
  };
}
