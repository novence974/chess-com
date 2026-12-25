/** /connect — owner-only bot dashboard. Token encrypted in D1, never shown. */
import {
  canAccept, sideToMove, movetimeMs, parseOnlineBots, rankBots,
  declineText, cancelText, matchFormats, type ChallengeLike, type MatchFormat,
} from './bot.js';

const LICHESS = 'https://lichess.org';
const STORE_KEY = 'arab-chess-bot-settings-v1';
const BOT_NAME = 'chessarab-bot';
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let token = '';
const settings = { limit: 180, inc: 2, autoMatch: true, autoStart: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')); } catch { /* defaults */ }
let me = '';
let running = false;
let abort: AbortController | null = null;
let wakeLock: { release(): Promise<void> } | null = null;
const games = new Set<string>();
const realtimeGames = new Set<string>();
let myRatings: Record<string, number> = {};
let matchmaking = false;
const triedBots = new Map<string, number>(); // username -> last tried epoch ms
let onlineCache = { at: 0, text: '' }; // one /api/bot/online fetch reused for every speed
let rateLimitedUntil = 0; // Lichess 429: stop challenging until this epoch ms
let pending: { id: string; resolve: (outcome: 'accepted' | 'declined') => void } | null = null;
let aiAuto = true; // Lichess AI level 8: automatic, repeats after every game

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const autoMatchOn = (): boolean => settings.autoMatch !== false;

function log(msg: string): void {
  const el = $('log');
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString()} — ${msg}`;
  el.prepend(line);
  while (el.children.length > 200) el.lastChild?.remove();
}
function status(msg: string): void { $('status').textContent = msg; }

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${LICHESS}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}
async function apiJson(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const res = await api(path, init);
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${path} → ${res.status} ${JSON.stringify(body).slice(0, 160)}`);
  return body;
}
const form = (data: Record<string, string | number | boolean>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(Object.entries(data).map(([k, v]) => [k, String(v)])),
});

function save(): void { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); }

async function checkAccount(): Promise<void> {
  const acc = await apiJson('/api/account');
  me = String(acc.username ?? '');
  const perfs = (acc.perfs ?? {}) as Record<string, { rating?: number } | undefined>;
  myRatings = Object.fromEntries(
    Object.entries(perfs).map(([k, v]) => [k, v?.rating ?? 1500]));
  const title = String(acc.title ?? '');
  if (me) status(`الحساب: ${me}${title === 'BOT' ? ' · BOT ✅' : ' · ليس BOT بعد'}`);
  $('upgradeBtn').hidden = title === 'BOT';
  const watch = $<HTMLAnchorElement>('watchProfile');
  watch.hidden = !me;
  if (me) watch.href = `${LICHESS}/@/${encodeURIComponent(me)}`;
  log(`تم التحقق من الحساب ${me} (${title || 'بدون لقب'})`);
}

/* ---------- engine worker (UCI over postMessage) ---------- */
class Engine {
  private w: Worker | null = null;
  private waiters: Array<{ pred: (l: string) => boolean; resolve: (l: string) => void }> = [];
  private queue: Promise<unknown> = Promise.resolve();

  async init(): Promise<void> {
    if (this.w) return;
    const script = new URL('arab-engine/arab-engine.js', document.baseURI);
    const w = new Worker(script.href);
    this.w = w;
    w.onmessage = (e: MessageEvent) => {
      const line = String(e.data);
      this.waiters = this.waiters.filter(({ pred, resolve }) => (pred(line) ? (resolve(line), false) : true));
    };
    await this.cmd('uci', (l) => l === 'uciok');
    this.send('setoption name Hash value 32');
    await this.cmd('isready', (l) => l === 'readyok');
  }
  private send(s: string): void { this.w?.postMessage(s); }
  private cmd(s: string, pred: (l: string) => boolean): Promise<string> {
    return new Promise((resolve) => { this.waiters.push({ pred, resolve }); this.send(s); });
  }
  bestMove(initialFen: string, moves: string, ms: number): Promise<string> {
    const run = async (): Promise<string> => {
      await this.init();
      const pos = initialFen && initialFen !== 'startpos'
        ? `position fen ${initialFen}${moves ? ` moves ${moves}` : ''}`
        : `position startpos${moves ? ` moves ${moves}` : ''}`;
      this.send(pos);
      const line = await this.cmd(`go movetime ${ms}`, (l) => l.startsWith('bestmove'));
      return line.split(/\s+/)[1] ?? '';
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
const engine = new Engine();

/* ---------- lichess streams ---------- */
async function stream(path: string, signal: AbortSignal, onEvent: (e: Record<string, unknown>) => void): Promise<void> {
  const res = await api(path, { signal });
  if (!res.ok || !res.body) throw new Error(`${path} → ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { onEvent(JSON.parse(line) as Record<string, unknown>); } catch { /* keepalive */ } }
    }
  }
}

async function playGame(gameId: string, signal: AbortSignal): Promise<void> {
  if (games.has(gameId)) return;
  games.add(gameId);
  const watch = $<HTMLAnchorElement>('watchGame');
  watch.hidden = false;
  watch.href = `${LICHESS}/${gameId}`;
  log(`بدأت مباراة ${gameId}`);
  $('liveInfo').textContent = `مباراة مباشرة ${gameId}`;
  let myColor: 'white' | 'black' | '' = '';
  let initialFen = 'startpos';
  let lastMoves = '\0';
  try {
    await stream(`/api/bot/game/stream/${gameId}`, signal, (e) => {
      void (async () => {
        if (e.type === 'gameFull') {
          if (e.speed !== 'correspondence') realtimeGames.add(gameId);
          const white = e.white as { id?: string } | undefined;
          myColor = white?.id?.toLowerCase() === me.toLowerCase() ? 'white' : 'black';
          initialFen = String(e.initialFen ?? 'startpos');
          await handleState(e.state as Record<string, unknown>);
        } else if (e.type === 'gameState') {
          await handleState(e);
        }
      })().catch((err) => log(`خطأ بالمباراة: ${String(err)}`));
    });
  } catch (err) {
    if (running) log(`انقطع بث المباراة ${gameId}: ${String(err)}`);
  } finally {
    games.delete(gameId);
    realtimeGames.delete(gameId);
  }

  async function handleState(state: Record<string, unknown> | undefined): Promise<void> {
    if (!state || !running || !myColor) return;
    const moves = String(state.moves ?? '');
    const gameStatus = String(state.status ?? 'started');
    if (gameStatus !== 'started' && gameStatus !== 'created') {
      log(`انتهت المباراة ${gameId}: ${gameStatus}${state.winner ? ` — الفائز ${String(state.winner)}` : ''}`);
      return;
    }
    if (moves === lastMoves) return;
    lastMoves = moves;
    renderBoard(initialFen, moves);
    const fen = initialFen === 'startpos'
      ? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' : initialFen;
    if (sideToMove(fen, moves) !== myColor) return;
    const remaining = Number(myColor === 'white' ? state.wtime : state.btime);
    const inc = Number(myColor === 'white' ? state.winc : state.binc) || 0;
    const best = await engine.bestMove(initialFen, moves, movetimeMs(remaining, inc));
    if (!best || best === '(none)' || !running) return;
    await apiJson(`/api/bot/game/${gameId}/move/${best}`, form({}));
    log(`لعب المحرك ${best} في ${gameId}`);
  }
}


/* ---------- auto-matchmaking: challenge online bots ourselves ---------- */

/** Send one challenge and wait for accept (gameStart) / decline / timeout. */
async function sendChallenge(username: string, rated: boolean, fmt: MatchFormat): Promise<boolean> {
  const body: Record<string, string | number | boolean> = {
    rated: String(rated), color: 'random', variant: 'standard',
  };
  if (fmt.daysPerTurn) body.daysPerTurn = fmt.daysPerTurn;
  else { body['clock.limit'] = fmt.limit ?? 180; body['clock.increment'] = fmt.inc ?? 0; }
  let res: Record<string, unknown>;
  try {
    res = await apiJson(`/api/challenge/${encodeURIComponent(username)}`, form(body));
  } catch (err) {
    log(`تعذّر تحدي ${username} (${fmt.label} ${rated ? 'مصنّفة' : 'غير مصنّفة'}): ${String(err)}`);
    if (String(err).includes('429')) rateLimitedUntil = Date.now() + 15 * 60_000;
    return false;
  }
  const ch = (res.challenge ?? res) as { id?: string };
  const id = String(ch.id ?? '');
  log(`أرسل تحدياً إلى ${username} — ${fmt.label} ${rated ? 'مصنّفة' : 'غير مصنّفة'}`);
  if (!id) return false;
  const outcome = await new Promise<'accepted' | 'declined' | 'timeout'>((resolve) => {
    pending = { id, resolve };
    setTimeout(() => { if (pending?.id === id) { pending = null; resolve('timeout'); } }, 25_000);
  });
  if (outcome === 'timeout' && running) {
    await apiJson(`/api/challenge/${id}/cancel`, form({})).catch(() => undefined);
    log(`لم يرد ${username} خلال المهلة، سُحب التحدي وانتقلنا لغيره`);
  }
  return outcome === 'accepted';
}

async function onlineBots(fmt: MatchFormat) {
  const speed = fmt.speed === 'correspondence' ? 'blitz' : fmt.speed;
  if (Date.now() - onlineCache.at > 5 * 60_000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await api('/api/bot/online', { signal: ctrl.signal });
      if (!res.ok) throw new Error(`/api/bot/online → ${res.status}`);
      onlineCache = { at: Date.now(), text: await res.text() };
    } finally { clearTimeout(timer); }
  }
  return parseOnlineBots(onlineCache.text, speed);
}

/** Challenge Lichess AI at fixed level 8 and wait for the game to finish. */
async function challengeAiAndWait(): Promise<boolean> {
  if (!running || realtimeGames.size > 0) return false;
  try {
    await apiJson('/api/challenge/ai', form({
      level: 8, 'clock.limit': settings.limit, 'clock.increment': settings.inc, color: 'random',
    }));
  } catch (err) {
    log(`تعذّر تحدي ذكاء Lichess مستوى 8: ${String(err)}`);
    if (String(err).includes('429')) rateLimitedUntil = Date.now() + 15 * 60_000;
    return false;
  }
  log('تحدى ذكاء Lichess مستوى 8 تلقائياً — يعيد بعد انتهاء كل مباراة');
  for (let i = 0; i < 20 && running && realtimeGames.size === 0; i++) await sleep(1_000);
  while (running && realtimeGames.size > 0) await sleep(2_000);
  return true;
}

/**
 * While running and idle, challenge online bots ourselves, nearest rating
 * first: rated, then casual, bot after bot; then the next speed format.
 * Never waits for incoming challenges only.
 */
async function matchmake(): Promise<void> {
  if (matchmaking) return;
  matchmaking = true;
  try {
    while (running && autoMatchOn()) {
      if (realtimeGames.size > 0) { await sleep(5_000); continue; }
      if (Date.now() < rateLimitedUntil) {
        if (!aiAuto || !(await challengeAiAndWait())) await sleep(30_000);
        continue;
      }
      const formats = matchFormats(settings.limit, settings.inc);
      let started = false;
      for (const fmt of formats) {
        if (!running || !autoMatchOn() || realtimeGames.size > 0 || Date.now() < rateLimitedUntil) break;
        let bots;
        try { bots = await onlineBots(fmt); } catch (err) {
          log(`تعذّر جلب البوتات المتصلة: ${String(err)}`);
          await sleep(30_000); break;
        }
        const cutoff = Date.now() - 2 * 60 * 60_000;
        const exclude = new Set([...triedBots].filter(([, t]) => t > cutoff).map(([u]) => u));
        const speed = fmt.speed === 'correspondence' ? 'blitz' : fmt.speed;
        const eligible = rankBots(bots, me, myRatings[speed] ?? 1500, exclude);
        const ranked = eligible.slice(0, 8);
        log(`بحث تلقائي (${fmt.label}): ${bots.length} بوتاً متصلاً، نتحدى الكل مرتبين الأقوى أولاً`);
        for (const bot of ranked) {
          if (!running || !autoMatchOn() || realtimeGames.size > 0 || Date.now() < rateLimitedUntil) break;
          triedBots.set(bot.username.toLowerCase(), Date.now());
          if (await sendChallenge(bot.username, true, fmt)) { started = true; break; }
          if (!running || realtimeGames.size > 0 || Date.now() < rateLimitedUntil) break;
          if (await sendChallenge(bot.username, false, fmt)) { started = true; break; }
          await sleep(10_000);
        }
        if (started) break;
      }
      if (!started && running && autoMatchOn() && realtimeGames.size === 0) {
        log('لم يقبل أي بوت هذه الجولة؛ تحدي ذكاء Lichess مستوى 8 ثم إعادة البحث');
        if (!aiAuto || !(await challengeAiAndWait())) await sleep(30_000);
      }
    }
  } finally { matchmaking = false; }
}

async function start(): Promise<void> {
  if (running || !token) { status('احفظ التوكن أولاً'); return; }
  await checkAccount();
  running = true;
  abort = new AbortController();
  $('startBtn').hidden = true;
  $('stopBtn').hidden = false;
  status('البوت شغال ✅');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  log('بدأ البوت: يرسل تحديات بنفسه للبوتات المتصلة (مصنّفة وغير مصنّفة، كل السرعات) ويقبل الواردة القياسية');
  void matchmake();
  while (running) {
    try {
      await stream('/api/stream/event', abort.signal, (e) => {
        void (async () => {
          if (e.type === 'challenge') {
            const c = e.challenge as ChallengeLike & { challenger?: { name?: string } };
            if (canAccept(c, realtimeGames.size > 0)) {
              await apiJson(`/api/challenge/${c.id}/accept`, form({}));
              log(`قبل تحدي ${c.challenger?.name ?? ''}`);
            } else {
              await apiJson(`/api/challenge/${c.id}/decline`, form({ reason: 'generic' })).catch(() => undefined);
              log(`رفض تحدياً خارج السياسة (${c.challenger?.name ?? ''})`);
            }
          } else if (e.type === 'challengeDeclined') {
            log(declineText(e));
            const id = String((e.challenge as { id?: string } | undefined)?.id ?? '');
            if (pending && pending.id === id) { const r = pending.resolve; pending = null; r('declined'); }
          } else if (e.type === 'challengeCanceled') {
            log(cancelText(e));
            const id = String((e.challenge as { id?: string } | undefined)?.id ?? '');
            if (pending && pending.id === id) { const r = pending.resolve; pending = null; r('declined'); }
          } else if (e.type === 'gameStart') {
            if (pending) { const r = pending.resolve; pending = null; r('accepted'); }
            const g = e.game as { id?: string; gameId?: string };
            const id = g.id ?? g.gameId ?? '';
            if (id && abort) void playGame(id, abort.signal);
          }
        })().catch((err) => log(`خطأ: ${String(err)}`));
      });
    } catch (err) {
      if (!running) break;
      log(`انقطع البث، إعادة بعد ٥ ثوانٍ: ${String(err)}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function stop(): void {
  running = false;
  abort?.abort();
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
  $('startBtn').hidden = false;
  $('stopBtn').hidden = true;
  status('البوت متوقف.');
  log('أُوقف البوت');
}

/* ---------- dashboard: stats, chart, live board ---------- */
const GLYPH: Record<string, string> = { k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟' };
function boardFromFen(fen: string): string[] {
  const rows = fen.split(' ')[0]!.split('/');
  const out: string[] = [];
  for (const row of rows) for (const ch of row) {
    if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push('');
    else out.push(ch);
  }
  return out.length === 64 ? out : Array(64).fill('');
}
function applyUci(board: string[], uci: string): void {
  const sq = (t: string) => (8 - Number(t[1])) * 8 + (t.charCodeAt(0) - 97);
  const from = sq(uci.slice(0, 2)); const to = sq(uci.slice(2, 4));
  const piece = board[from] ?? '';
  if (piece.toLowerCase() === 'p' && board[to] === '' && uci[0] !== uci[2]) board[to + (piece === 'P' ? 8 : -8)] = '';
  board[to] = uci[4] ? (piece === piece.toUpperCase() ? uci[4].toUpperCase() : uci[4]) : piece;
  board[from] = '';
  if (piece.toLowerCase() === 'k' && Math.abs(to - from) === 2) {
    const r = Math.floor(from / 8) * 8;
    if (to > from) { board[r + 5] = board[r + 7] ?? ''; board[r + 7] = ''; }
    else { board[r + 3] = board[r] ?? ''; board[r] = ''; }
  }
}
function paintBoard(board: string[]): void {
  const el = $('liveBoard');
  el.replaceChildren(...board.map((piece, i) => {
    const cell = document.createElement('i');
    cell.className = `${(Math.floor(i / 8) + i) % 2 ? 'd' : 'l'} ${piece && piece === piece.toUpperCase() ? 'w' : 'b'}`;
    cell.textContent = piece ? GLYPH[piece.toLowerCase()] ?? '' : '';
    return cell;
  }));
}
function renderBoard(initialFen: string, moves: string): void {
  const fen = initialFen === 'startpos' ? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' : initialFen;
  const board = boardFromFen(fen);
  for (const m of moves.trim().split(/\s+/).filter(Boolean)) applyUci(board, m);
  paintBoard(board);
  $('liveMoves').textContent = moves;
}
async function refreshStats(): Promise<void> {
  try {
    const [u, w] = await Promise.all([
      fetch(`${LICHESS}/api/user/${me || BOT_NAME}`).then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/bot-status').then((r) => r.ok ? r.json() : null).catch(() => null),
    ]) as [any, any];
    const c = u?.count ?? {}; const perfs = u?.perfs ?? {};
    const cell = (label: string, v: unknown) => `<span><small>${label}</small><b>${v ?? '—'}</b></span>`;
    $('stats').innerHTML = [
      cell('الحالة', w?.status === 'running' || running ? 'يعمل الآن' : u?.online ? 'متصل' : '—'),
      cell('المباريات', c.all), cell('فوز', c.win), cell('تعادل', c.draw), cell('خسارة', c.loss),
      cell('يلعب الآن', u?.playing ? 'نعم' : 'لا'),
      ...['bullet','blitz','rapid','classical'].map((k) => cell(k, perfs[k]?.rating)),
    ].join('');
  } catch { /* next tick */ }
}
async function refreshChart(): Promise<void> {
  try {
    const data = await fetch(`${LICHESS}/api/user/${me || BOT_NAME}/rating-history`).then((r) => r.json()) as any[];
    const best = data.filter((d) => d.points?.length > 1).sort((a, b) => b.points.length - a.points.length)[0];
    const canvas = $<HTMLCanvasElement>('chart'); const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!best) { $('chartInfo').textContent = 'لا بيانات تصنيف بعد'; return; }
    const pts = best.points as number[][];
    const vals = pts.map((p) => p[3]!);
    const min = Math.min(...vals) - 20; const max = Math.max(...vals) + 20;
    ctx.strokeStyle = '#5F4730'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = canvas.height * i / 4; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke(); }
    ctx.strokeStyle = '#C0A483'; ctx.lineWidth = 2.5; ctx.beginPath();
    pts.forEach((p, i) => {
      const x = i / (pts.length - 1) * (canvas.width - 16) + 8;
      const y = canvas.height - 12 - (p[3]! - min) / (max - min) * (canvas.height - 24);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
    $('chartInfo').textContent = `${best.name}: ${vals[vals.length - 1]} (الأدنى ${Math.min(...vals)} · الأعلى ${Math.max(...vals)})`;
  } catch { /* next tick */ }
}
async function refreshLive(): Promise<void> {
  if (realtimeGames.size > 0) return; // local game already paints the board
  try {
    const g = await fetch(`${LICHESS}/api/user/${me || BOT_NAME}/current-game`).then((r) => r.ok ? r.json() : null) as any;
    if (!g?.id) { $('liveInfo').textContent = 'لا مباراة مباشرة الآن'; return; }
    $('liveInfo').textContent = `${g.players?.white?.user?.name ?? ''} ضد ${g.players?.black?.user?.name ?? ''} · ${g.speed ?? ''}`;
    if (g.fen) { paintBoard(boardFromFen(g.fen)); $('liveMoves').textContent = g.moves ?? ''; }
  } catch { /* next tick */ }
}

/* ---------- wiring ---------- */
async function loadToken(): Promise<void> {
  try {
    const r = await fetch('/api/admin/bot-token', { headers: { accept: 'application/json' } });
    const d = await r.json() as { stored?: boolean; token?: string };
    token = d.token ?? '';
  } catch { token = ''; }
  $('tokenPanel').hidden = !!token;
  $('wipeBtn').hidden = !token;
  $('tokenState').textContent = token ? 'التوكن محفوظ مشفراً في قاعدة البيانات ✅' : 'لم يُحفظ توكن بعد';
}
function paintToggles(): void {
  const a = $('autoStartBtn');
  a.textContent = `التشغيل التلقائي: ${settings.autoStart ? 'يعمل ✅' : 'متوقف'}`;
  a.setAttribute('aria-pressed', String(settings.autoStart));
  const ai = $('aiBtn');
  ai.textContent = `ذكاء Lichess مستوى 8: ${aiAuto ? 'تلقائي ✅' : 'متوقف'}`;
  ai.setAttribute('aria-pressed', String(aiAuto));
}
async function main(): Promise<void> {
  $<HTMLSelectElement>('limitSel').value = String(settings.limit);
  $<HTMLSelectElement>('incSel').value = String(settings.inc);
  paintBoard(boardFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  paintToggles();
  $('startBtn').addEventListener('click', () => void start().catch((e) => { status(String(e)); stop(); }));
  $('stopBtn').addEventListener('click', stop);
  $('autoStartBtn').addEventListener('click', () => {
    settings.autoStart = !settings.autoStart; save(); paintToggles();
    log(settings.autoStart ? 'التشغيل التلقائي مفعّل' : 'التشغيل التلقائي متوقف');
    if (settings.autoStart && token && !running) void start().catch((e) => status(String(e)));
  });
  $('aiBtn').addEventListener('click', () => {
    aiAuto = !aiAuto; paintToggles();
    log(aiAuto ? 'ذكاء Lichess مستوى 8 تلقائي ومتكرر' : 'أُوقف ذكاء Lichess التلقائي');
    if (aiAuto && running) void matchmake();
  });
  for (const id of ['limitSel', 'incSel']) $(id).addEventListener('change', () => {
    settings.limit = Number($<HTMLSelectElement>('limitSel').value);
    settings.inc = Number($<HTMLSelectElement>('incSel').value);
    save();
  });
  $('saveTokenBtn').addEventListener('click', () => void (async () => {
    const value = $<HTMLInputElement>('token').value.trim();
    if (!value) { status('الصق التوكن أولاً'); return; }
    const r = await fetch('/api/admin/bot-token', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-ac-request': '1' },
      body: JSON.stringify({ token: value }),
    });
    $<HTMLInputElement>('token').value = '';
    if (!r.ok) { status('تعذّر حفظ التوكن'); return; }
    await loadToken();
    await checkAccount().catch((e) => log(String(e)));
    status('حُفظ التوكن. اضغط تشغيل البوت.');
  })());
  $('wipeBtn').addEventListener('click', () => void (async () => {
    if (!confirm('حذف التوكن من قاعدة البيانات؟')) return;
    stop();
    await fetch('/api/admin/bot-token', { method: 'DELETE', headers: { 'x-ac-request': '1' } });
    localStorage.removeItem('arab-chess-connect-vault-v1');
    await loadToken();
  })());
  $('upgradeBtn').addEventListener('click', () => void (async () => {
    if (!confirm('ترقية الحساب إلى BOT نهائية. متأكد؟')) return;
    await apiJson('/api/bot/account/upgrade', form({}));
    await checkAccount();
  })().catch((e) => status(String(e))));
  $('challengeBotBtn').addEventListener('click', () => void (async () => {
    if (!running) { status('شغّل البوت أولاً'); return; }
    const name = $<HTMLInputElement>('botName').value.trim();
    if (!name) return;
    const fmt: MatchFormat = { label: 'يدوي', speed: 'blitz', limit: settings.limit, inc: settings.inc };
    if (!(await sendChallenge(name, true, fmt))) await sendChallenge(name, false, fmt);
  })().catch((e) => status(String(e))));

  await loadToken();
  if (token) await checkAccount().catch((e) => log(String(e)));
  status(token ? 'جاهز' : 'احفظ التوكن مرة واحدة');
  void refreshStats(); void refreshChart(); void refreshLive();
  setInterval(() => void refreshStats(), 5_000);
  setInterval(() => void refreshLive(), 2_000);
  setInterval(() => void refreshChart(), 60_000);
  if (settings.autoStart && token) void start().catch((e) => status(String(e)));
}
void main();
