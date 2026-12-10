/**
 * Client for our own game server (apps/server, protocol v2). The server is the authority on
 * legality, clocks and results; this class only keeps one WebSocket open, says hello with the
 * guest token it was given last time (and the account's sign-in token when signed in),
 * reconnects with backoff, and hands every server message to the app.
 */
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage, type TimeControl, type Color } from '@arab-chess/protocol';

export type ServerConn = 'off' | 'connecting' | 'online' | 'reconnecting';
export type { ServerMessage, TimeControl };

const TOKEN_KEY = 'arab-chess:server-token';

export class ArabServerClient {
  readonly url: string;
  conn: ServerConn = 'off';
  me: { id: string; name: string; ratings: Extract<ServerMessage, { t: 'welcome' }>['ratings']; account: boolean } | null = null;
  onMessage: (m: ServerMessage) => void = () => undefined;
  onConn: (c: ServerConn) => void = () => undefined;
  private ws: WebSocket | null = null;
  private name = '';
  private wanted = false;
  private retry = 0;
  private retryTimer = 0;
  private queue: ClientMessage[] = [];

  private readonly authToken: () => Promise<string | null>;

  constructor(url: string, authToken: () => Promise<string | null> = async () => null) { this.url = url; this.authToken = authToken; }

  /** Open the connection (idempotent). Messages sent before the welcome are queued. */
  connect(name: string): void {
    this.name = name;
    this.wanted = true;
    if (this.ws && this.ws.readyState <= 1) return;
    this.open();
  }

  close(): void {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = null;
    this.setConn('off');
  }

  send(m: ClientMessage): void {
    if (this.ws?.readyState === 1 && this.me) this.ws.send(JSON.stringify(m));
    else { this.queue.push(m); if (!this.wanted) this.connect(this.name); }
  }

  seek(tc: TimeControl, rated: boolean) { this.send({ t: 'seek', tc, rated }); }
  cancelSeek() { this.send({ t: 'cancel-seek' }); }
  invite(tc: TimeControl, color: Color | 'random') { this.send({ t: 'create-invite', tc, color }); }
  join(gameId: string) { this.send({ t: 'join', gameId }); }
  move(gameId: string, uci: string, ply: number) { this.send({ t: 'move', gameId, uci, ply }); }
  resign(gameId: string) { this.send({ t: 'resign', gameId }); }
  offerDraw(gameId: string) { this.send({ t: 'draw-offer', gameId }); }
  answerDraw(gameId: string, yes: boolean) { this.send({ t: yes ? 'draw-accept' : 'draw-decline', gameId }); }

  private setConn(c: ServerConn) { if (this.conn !== c) { this.conn = c; this.onConn(c); } }

  private open() {
    this.setConn(this.retry ? 'reconnecting' : 'connecting');
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = async () => {
      const token = localStorage.getItem(TOKEN_KEY) ?? undefined;
      const auth = await this.authToken().catch(() => null);
      if (this.ws !== ws || ws.readyState !== 1) return;
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, ...(token ? { token } : {}), ...(this.name ? { name: this.name.slice(0, 40) } : {}), ...(auth ? { auth } : {}) } satisfies ClientMessage));
    };
    ws.onmessage = (e) => {
      let m: ServerMessage;
      try { m = JSON.parse(String(e.data)) as ServerMessage; } catch { return; }
      if (m.t === 'welcome') {
        localStorage.setItem(TOKEN_KEY, m.token);
        this.me = { id: m.userId, name: m.name, ratings: m.ratings, account: !!m.account };
        this.retry = 0;
        this.setConn('online');
        const q = this.queue; this.queue = [];
        for (const x of q) ws.send(JSON.stringify(x));
      }
      this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.me = null;
      if (this.wanted) this.scheduleRetry(); else this.setConn('off');
    };
  }

  private scheduleRetry() {
    this.setConn('reconnecting');
    const wait = Math.min(15000, 1000 * 2 ** this.retry++);
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => { if (this.wanted) this.open(); }, wait);
  }
}

/** "10+5" → { initialMs, incrementMs } for the server. */
export function tcFromId(id: string): TimeControl {
  const [m, s] = id.split('+').map(Number);
  return { initialMs: Math.round((m ?? 10) * 60000), incrementMs: Math.round((s ?? 0) * 1000) };
}
/** The reverse, for the local GameSession. */
export const tcId = (tc: TimeControl) => `${+(tc.initialMs / 60000).toFixed(2)}+${Math.round(tc.incrementMs / 1000)}`;
