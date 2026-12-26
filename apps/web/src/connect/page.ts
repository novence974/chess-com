/** /connect — owner-only bot dashboard. Token encrypted in D1, never shown. */
import {
  canAccept, sideToMove, movetimeMs, parseOnlineBots, rankBots,
  declineText, cancelText, matchFormats, materialBalance, parseEngineScore,
  challengeWaitMs, rateLimitCooldownMs, isRateLimitError,
  OWNER_LIMIT_SEC, OWNER_INC_SEC, ACCEPT_WAIT_MS, SEARCH_EVERY_MS, BOT_GREETING, challengeText,
  TAB_LEASE_HEARTBEAT_MS, DECLINE_EXCLUDE_MS, TIMEOUT_EXCLUDE_MS,
  type ChallengeLike, type MatchFormat,
} from './bot.js';

const LICHESS = 'https://lichess.org';
const BOT_ID = new URLSearchParams(location.search).get('bot') || 'northna';
const STORE_KEY = `arab-chess-bot-settings-${BOT_ID}`; // per-bot settings, never shared
let BOT_NAME = 'chessarab-bot'; // Lichess username of THIS bot, from the registry
let BOT_DISPLAY = 'Northna';
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let token = '';
const settings = { limit: OWNER_LIMIT_SEC, inc: OWNER_INC_SEC, autoMatch: true, autoStart: false, aiAuto: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')); } catch { /* defaults */ }
settings.limit = OWNER_LIMIT_SEC; settings.inc = OWNER_INC_SEC; // owner: 1+0 fixed
let me = '';
let running = false;
let abort: AbortController | null = null;
let wakeLock: { release(): Promise<void> } | null = null;
let leaseTimer: ReturnType<typeof setInterval> | null = null;
let leaseHeld = false;
const games = new Set<string>();
const realtimeGames = new Set<string>();
let myRatings: Record<string, number> = {};
let matchmaking = false;
const triedBots = new Map<string, number>(); // username -> last timeout epoch ms
const declinedBots = new Map<string, number>(); // username -> last decline (rest 24h)
const knownAcceptors = new Set<string>(); // bots that accepted us before: priority
const MEMORY_KEY = `arab-chess-bot-memory-${BOT_ID}`;
try {
  const m = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}') as { known?: string[]; declined?: [string, number][]; tried?: [string, number][] };
  for (const u of m.known ?? []) knownAcceptors.add(u);
  for (const [u, t] of m.declined ?? []) declinedBots.set(u, t);
  for (const [u, t] of m.tried ?? []) triedBots.set(u, t);
} catch { /* fresh memory */ }
function saveMemory(): void {
  try { localStorage.setItem(MEMORY_KEY, JSON.stringify({
    known: [...knownAcceptors].slice(-200),
    declined: [...declinedBots].slice(-200), tried: [...triedBots].slice(-200),
  })); } catch { /* storage full/blocked */ }
}
function rememberOutcome(username: string, outcome: 'accepted' | 'declined' | 'timeout'): void {
  const u = username.toLowerCase();
  if (outcome === 'accepted') { knownAcceptors.add(u); declinedBots.delete(u); triedBots.delete(u); }
  else if (outcome === 'declined') declinedBots.set(u, Date.now());
  else triedBots.set(u, Date.now());
  saveMemory();
}
let onlineCache = { at: 0, text: '' }; // one /api/bot/online fetch reused for every speed
let rateLimitedUntil = 0; // Lichess 429: no outgoing challenge until this epoch ms
let rateLimitStreak = 0; // consecutive 429s, drives the exponential cooldown
let lastChallengeAt = 0; // last outgoing challenge POST (bot or AI)
let challengeInFlight = false; // one challenge at a time, never parallel
let pending: { id: string; resolve: (outcome: 'accepted' | 'declined') => void } | null = null;
let aiAuto = settings.aiAuto !== false; // Lichess AI level 8 toggle, remembered
/* live chart state */
type ChartPoint = { t: number; v: number; label: string };
let chartMode: 'eval' | 'rating' = 'eval';
const evalPts: ChartPoint[] = [];   // pawns, bot perspective, one per move
const ratingPts: ChartPoint[] = []; // seeded from history, appended live
let ratingName = '';
let livePerspective: 'white' | 'black' = 'white';
let lastChartMoves = '';
let chartPulse = false;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const autoMatchOn = (): boolean => true; // pressing start always searches

/** A 429 starts a growing cooldown with NO challenges at all (AI included);
 * matchmaking resumes on its own when it ends. Per lichess.org/api: wait at
 * least a minute after a 429 and reduce request frequency before retrying. */
function noteRateLimited(): void {
  rateLimitStreak += 1;
  const wait = rateLimitCooldownMs(rateLimitStreak);
  rateLimitedUntil = Date.now() + wait;
  log(`⛔ حدّ Lichess للمعدل (429) للمرة ${rateLimitStreak}: تهدئة ${Math.round(wait / 60_000)} دقائق بلا أي تحديات، ثم يكمل البوت تلقائياً`);
  now(`تهدئة 429: باقي ${Math.round(wait / 1000)} ثانية بلا تحديات`);
}

/** Wait until the challenge gap and any 429 cooldown have both passed. */
async function waitForChallengeSlot(): Promise<boolean> {
  for (;;) {
    if (!running) return false;
    const wait = challengeWaitMs(Date.now(), lastChallengeAt, rateLimitedUntil);
    if (wait <= 0) return true;
    now(`ينتظر خانة التحدي التالية: باقي ${Math.ceil(wait / 1000)} ثانية (فاصل Lichess الآمن)`);
    await sleep(Math.min(wait, 1_000));
  }
}

let logCount = 0;
let nowText = 'البوت متوقف — اضغط تشغيل البوت';
/** What the bot is doing right now; refreshed every second in the bar. */
function now(msg: string): void { nowText = msg; paintNow(); }
function paintNow(): void {
  const el = document.getElementById('nowLine');
  if (el) el.textContent = `${new Date().toLocaleTimeString()} — ${nowText}`;
}
/** Detailed live log: every event, millisecond timestamp, newest first. */
function log(msg: string): void {
  const el = $('log');
  const line = document.createElement('div');
  const t = new Date();
  const ms = String(t.getMilliseconds()).padStart(3, '0');
  line.textContent = `${t.toLocaleTimeString()}.${ms} — ${msg}`;
  el.prepend(line);
  logCount += 1;
  const counter = document.getElementById('logCount');
  if (counter) counter.textContent = `(${logCount} حدث)`;
  while (el.children.length > 1000) el.lastChild?.remove();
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
  log(`👤 تم التحقق من الحساب ${me} (${title || 'بدون لقب'}) · تصنيفاته: ${Object.entries(myRatings).map(([k, v]) => `${k} ${v}`).join('، ')}`);
}

/* ---------- engine worker (UCI over postMessage) ---------- */
class Engine {
  /** Last search score in centipawns, from the bot's side (it is to move). */
  lastScoreCp: number | null = null;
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
      const score = parseEngineScore(line);
      if (score !== null) this.lastScoreCp = score;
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
  log(`♟️ بدأت مباراة ${gameId} — الرابط lichess.org/${gameId}`);
  now(`يلعب مباراة ${gameId} الآن`);
  $('liveInfo').textContent = `مباراة مباشرة ${gameId}`;
  let myColor: 'white' | 'black' | '' = '';
  let initialFen = 'startpos';
  let lastMoves = '\0';
  try {
    await stream(`/api/bot/game/stream/${gameId}`, signal, (e) => {
      void (async () => {
        if (e.type === 'gameFull') {
          if (e.speed !== 'correspondence') realtimeGames.add(gameId);
          const white = e.white as { id?: string; name?: string; rating?: number } | undefined;
          const black = e.black as { id?: string; name?: string; rating?: number } | undefined;
          myColor = white?.id?.toLowerCase() === me.toLowerCase() ? 'white' : 'black';
          const opp = myColor === 'white' ? black : white;
          log(`♟️ الخصم: ${opp?.name ?? opp?.id ?? '؟'}${opp?.rating ? ` (${opp.rating})` : ''} · لوننا ${myColor === 'white' ? 'الأبيض' : 'الأسود'} · السرعة ${String(e.speed ?? '')} · ${e.rated ? 'مصنّفة' : 'غير مصنّفة'}`);
          livePerspective = myColor;
          evalPts.length = 0; lastChartMoves = '';
          pushEvalPoint(0, 'بداية المباراة');
          initialFen = String(e.initialFen ?? 'startpos');
          const greeting = BOT_GREETING.replace('Northna', BOT_DISPLAY);
          log(`💬 أرسل تحية الدردشة: "${greeting}"`);
          void apiJson(`/api/bot/game/${gameId}/chat`, form({ room: 'player', text: greeting })).catch((err) => log(`تعذّر إرسال التحية: ${String(err)}`));
          await handleState(e.state as Record<string, unknown>);
        } else if (e.type === 'gameState') {
          await handleState(e);
        } else if (e.type === 'chatLine' && String(e.username ?? '').toLowerCase() !== me.toLowerCase()) {
          log(`💬 دردشة الخصم ${String(e.username ?? '')}: "${String(e.text ?? '')}"`);
          const greeting = BOT_GREETING.replace('Northna', BOT_DISPLAY);
          log(`💬 ردّ البوت بالتحية: "${greeting}"`);
          void apiJson(`/api/bot/game/${gameId}/chat`, form({ room: 'player', text: greeting })).catch((err) => log(`تعذّر الرد بالدردشة: ${String(err)}`));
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
      const endMoves = String(state.moves ?? '').trim().split(/\s+/).filter(Boolean).length;
      log(`🏁 انتهت المباراة ${gameId}: ${gameStatus}${state.winner ? ` — الفائز ${state.winner === myColor ? 'نحن 🏆' : 'الخصم'}` : ' — تعادل'} بعد ${endMoves} نقلة`);
      now('انتهت المباراة — يبحث عن مباراة جديدة');
      return;
    }
    if (moves === lastMoves) return;
    const prevCount = lastMoves.trim() && lastMoves !== '\0' ? lastMoves.trim().split(/\s+/).length : 0;
    lastMoves = moves;
    const moveList = moves.trim().split(/\s+/).filter(Boolean);
    for (let i = prevCount; i < moveList.length; i++) {
      const mine = (i % 2 === 0) === (myColor === 'white');
      if (!mine) log(`♟️ نقلة الخصم ${Math.floor(i / 2) + 1}: ${moveList[i]} · وقتنا ${Math.round(Number(myColor === 'white' ? state.wtime : state.btime) / 1000)}ث · وقته ${Math.round(Number(myColor === 'white' ? state.btime : state.wtime) / 1000)}ث`);
    }
    renderBoard(initialFen, moves);
    const fen = initialFen === 'startpos'
      ? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' : initialFen;
    if (sideToMove(fen, moves) !== myColor) return;
    const remaining = Number(myColor === 'white' ? state.wtime : state.btime);
    const inc = Number(myColor === 'white' ? state.winc : state.binc) || 0;
    const thinkMs = movetimeMs(remaining, inc);
    now(`المحرك يفكر الآن (${thinkMs}ms) في ${gameId} — وقتنا ${Math.round(remaining / 1000)} ثانية`);
    const best = await engine.bestMove(initialFen, moves, thinkMs);
    if (engine.lastScoreCp !== null) {
      pushEvalPoint(Math.max(-15, Math.min(15, engine.lastScoreCp / 100)),
        `تقييم المحرك ${best}`);
    }
    if (!best || best === '(none)' || !running) return;
    await apiJson(`/api/bot/game/${gameId}/move/${best}`, form({}));
    log(`♟️ لعب المحرك ${best} في ${gameId}${engine.lastScoreCp !== null ? ` · تقييمه ${(engine.lastScoreCp / 100).toFixed(2)}` : ''} · وقتنا ${Math.round(remaining / 1000)}ث`);
    now(`لعب ${best} — ينتظر نقلة الخصم في ${gameId}`);
  }
}


/* ---------- auto-matchmaking: challenge online bots ourselves ---------- */

/** Send one challenge and wait for accept (gameStart) / decline / timeout. */
async function sendChallenge(username: string, rated: boolean, fmt: MatchFormat): Promise<boolean> {
  if (challengeInFlight) return false; // one request at a time (Lichess API)
  challengeInFlight = true; // claim before waiting so nothing runs parallel
  if (!(await waitForChallengeSlot())) { challengeInFlight = false; return false; }
  try {
  const body: Record<string, string | number | boolean> = {
    rated: String(rated), color: 'random', variant: 'standard',
  };
  if (fmt.daysPerTurn) body.daysPerTurn = fmt.daysPerTurn;
  else { body['clock.limit'] = fmt.limit ?? 180; body['clock.increment'] = fmt.inc ?? 0; }
  let res: Record<string, unknown>;
  try {
    lastChallengeAt = Date.now();
    res = await apiJson(`/api/challenge/${encodeURIComponent(username)}`, form(body));
    rateLimitStreak = 0;
  } catch (err) {
    log(`❌ تعذّر إرسال تحدي ${username} (${fmt.label} ${rated ? 'مصنّفة' : 'غير مصنّفة'}): ${String(err)}`);
    if (isRateLimitError(err)) noteRateLimited();
    return false;
  }
  const ch = (res.challenge ?? res) as { id?: string };
  const id = String(ch.id ?? '');
  log(`📤 أرسل تحدياً إلى ${username} — ${fmt.label} ${rated ? 'مصنّفة' : 'غير مصنّفة'} · رقم التحدي ${id || '؟'} · ينتظر القبول ٢٠ ثانية`);
  now(`أرسل تحدياً إلى ${username} وينتظر قبوله (٢٠ ثانية)`);
  if (!id) return false;
  const outcome = await new Promise<'accepted' | 'declined' | 'timeout'>((resolve) => {
    pending = { id, resolve };
    setTimeout(() => { if (pending?.id === id) { pending = null; resolve('timeout'); } }, ACCEPT_WAIT_MS);
  });
  if (outcome === 'accepted') log(`✅ قبل ${username} التحدي — تبدأ المباراة`);
  if (outcome === 'declined') log(`❌ انتهى تحدي ${username} بالرفض أو الإلغاء (التفاصيل في حدث Lichess أعلاه)`);
  if (outcome === 'timeout' && running) {
    log(`⏳ لم يرد ${username} خلال ٢٠ ثانية — يسحب التحدي ${id} الآن`);
    await apiJson(`/api/challenge/${id}/cancel`, form({}))
      .then(() => log(`↩️ سُحب تحدي ${username} بنجاح ونبحث من جديد`))
      .catch((err) => log(`تعذّر سحب تحدي ${username}: ${String(err)}`));
  }
  rememberOutcome(username, outcome);
  return outcome === 'accepted';
  } finally { challengeInFlight = false; }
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
  if (!running || realtimeGames.size > 0 || challengeInFlight) return false;
  challengeInFlight = true;
  if (!(await waitForChallengeSlot())) { challengeInFlight = false; return false; }
  try {
    lastChallengeAt = Date.now();
    await apiJson('/api/challenge/ai', form({
      level: 8, 'clock.limit': settings.limit, 'clock.increment': settings.inc, color: 'random',
    }));
    rateLimitStreak = 0;
  } catch (err) {
    challengeInFlight = false;
    log(`تعذّر تحدي ذكاء Lichess مستوى 8: ${String(err)}`);
    if (isRateLimitError(err)) noteRateLimited();
    return false;
  }
  challengeInFlight = false;
  log('🤖 تحدّى ذكاء Lichess مستوى 8 تلقائياً — يعيد بعد انتهاء كل مباراة');
  now('يلعب ضد ذكاء Lichess مستوى 8');
  for (let i = 0; i < 20 && running && realtimeGames.size === 0; i++) await sleep(1_000);
  while (running && realtimeGames.size > 0) await sleep(2_000);
  return true;
}

/** Accept challenges that arrived before the event stream opened or were
 * missed by it: poll GET /api/challenge (incoming list) each search. */
async function acceptPendingChallenges(): Promise<void> {
  if (!running || realtimeGames.size > 0) return;
  try {
    const data = await apiJson('/api/challenge') as { in?: Array<ChallengeLike & { challenger?: { name?: string; id?: string; rating?: number } }> };
    const incoming = data.in ?? [];
    if (incoming.length) log(`📥 قائمة التحديات الواردة الآن: ${incoming.length} — ${incoming.map((c) => challengeText(c)).join(' | ')}`);
    for (const c of incoming) {
      if ((c.challenger?.id ?? c.challenger?.name ?? '').toLowerCase() === me.toLowerCase()) continue;
      if (!canAccept(c, realtimeGames.size > 0)) {
        log(`🚫 لن يقبل وارداً من ${challengeText(c)} — ${realtimeGames.size > 0 ? 'مباراة جارية الآن' : 'خارج السياسة (نوع/سرعة لا يلعبها المحرك)'}`);
        continue;
      }
      log(`✅ يقبل تحدياً وارداً من ${challengeText(c)} (من قائمة التحديات)`);
      await apiJson(`/api/challenge/${c.id}/accept`, form({}));
      log(`✅ قُبل تحدي ${c.challenger?.name ?? ''} — تبدأ المباراة`);
      return; // one game at a time
    }
  } catch (err) { if (isRateLimitError(err)) noteRateLimited(); }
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
      now('يبحث الآن: يفحص التحديات الواردة والبوتات المتصلة');
      await acceptPendingChallenges();
      if (realtimeGames.size > 0) { now('مباراة جارية — لا يقبل ولا يرسل أي تحدي ثانٍ'); await sleep(SEARCH_EVERY_MS); continue; }
      if (Date.now() < rateLimitedUntil) {
        // Cooldown: send nothing (AI included) or Lichess extends the 429.
        // Sleep it out in slices, then resume searching automatically.
        await sleep(Math.min(rateLimitedUntil - Date.now(), 30_000));
        continue;
      }
      const formats = matchFormats(OWNER_LIMIT_SEC, OWNER_INC_SEC).slice(0, 3); // 3+2 rated, then 1+0, then rapid
      let started = false;
      for (const fmt of formats) {
        if (!running || !autoMatchOn() || realtimeGames.size > 0 || Date.now() < rateLimitedUntil) break;
        let bots;
        try { bots = await onlineBots(fmt); } catch (err) {
          log(`تعذّر جلب البوتات المتصلة: ${String(err)}`);
          if (isRateLimitError(err)) noteRateLimited();
          await sleep(60_000); break;
        }
        const nowMs = Date.now();
        const exclude = new Set([
          ...[...declinedBots].filter(([, t]) => nowMs - t < DECLINE_EXCLUDE_MS).map(([u]) => u),
          ...[...triedBots].filter(([, t]) => nowMs - t < TIMEOUT_EXCLUDE_MS).map(([u]) => u),
        ]);
        const speed = fmt.speed === 'correspondence' ? 'blitz' : fmt.speed;
        const eligible = rankBots(bots, me, myRatings[speed] ?? 1500, exclude, knownAcceptors);
        const ranked = eligible.slice(0, 4);
        const skippedFake = bots.filter((b) => b.games === 0).length;
        log(`🔎 بحث (${fmt.label}): ${bots.length} بوتاً متصلاً · مؤهل ${eligible.length} · استُبعد ${skippedFake} بتصنيف وهمي بلا مباريات (بوتات أفضلية ترفض القياسي) · جرّبنا مؤخراً ${exclude.size}`);
        log(`🎯 خصوم عشوائيون من مستوانا إلى أعلى بـ200 نقطة (تصنيفنا ${myRatings[speed] ?? 1500}): ${ranked.map((b) => `${b.username} (${b.rating}${b.prov ? ' مؤقت' : ''}، ${b.games} مباراة)`).join('، ') || 'لا أحد'}`);
        for (const bot of ranked) {
          if (!running || !autoMatchOn() || realtimeGames.size > 0 || Date.now() < rateLimitedUntil) break;
          // One fresh opponent per 65s slot, rated only: never burn the
          // next slot re-trying the same bot casual right after a decline.
          if (await sendChallenge(bot.username, true, fmt)) { started = true; break; }
        }
        if (started) break;
      }
      if (!started && running && autoMatchOn() && realtimeGames.size === 0) {
        log(aiAuto ? 'لم يقبل أي بوت هذه الجولة؛ تحدي ذكاء Lichess مستوى 8 ثم إعادة البحث' : 'لم يقبل أي بوت هذه الجولة وذكاء Lichess موقوف — يعيد البحث بعد ١٠ ثوانٍ');
        if (Date.now() >= rateLimitedUntil && aiAuto) await challengeAiAndWait();
        else await sleep(SEARCH_EVERY_MS); // scan again in 10s; sends keep the 65s gap
      }
    }
  } finally { matchmaking = false; }
}

/* ---------- tab / 24-7 exchange lock ----------
 * Lichess allows ONE event stream per token. While this tab runs it holds
 * a short lease (renewed by heartbeat); the 24/7 Worker yields the stream
 * and pauses. Stopping the tab releases the lease and the Worker resumes
 * by itself; if the tab dies, the lease expires within 45s. */
async function leaseCall(method: 'POST' | 'DELETE'): Promise<boolean> {
  try {
    const r = await fetch(`/api/admin/bot-lease?id=${encodeURIComponent(BOT_ID)}`, {
      method, headers: { 'x-ac-request': '1' }, keepalive: true,
    });
    return r.ok;
  } catch { return false; }
}
async function acquireLease(): Promise<void> {
  leaseHeld = await leaseCall('POST');
  if (leaseHeld) {
    log('🔒 قفل التبادل: بوت 24/7 توقف مؤقتاً — بث الأحداث لهذا التبويب وحده');
    await sleep(3_000); // let the Worker close its stream before we open ours
    leaseTimer = setInterval(() => { void leaseCall('POST'); }, TAB_LEASE_HEARTBEAT_MS);
  } else {
    log('⚠️ تعذّر أخذ قفل التبادل (بوت بلا Worker 24/7 أو القفل غير متاح) — يكمل التبويب وحده');
  }
}
function releaseLease(): void {
  if (leaseTimer) clearInterval(leaseTimer);
  leaseTimer = null;
  if (leaseHeld) {
    leaseHeld = false;
    void leaseCall('DELETE');
    log('🔓 قفل التبادل: أُطلق — بوت 24/7 يرجع وحده الآن');
  }
}
addEventListener('beforeunload', () => { if (leaseHeld) void leaseCall('DELETE'); });

async function start(): Promise<void> {
  if (running || !token) { status('احفظ التوكن أولاً'); return; }
  await acquireLease();
  await checkAccount();
  running = true;
  abort = new AbortController();
  $('startBtn').hidden = true;
  $('stopBtn').hidden = false;
  status('البوت شغال ✅');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  log('▶️ بدأ البوت: بحث كل ١٠ ثوانٍ · انتظار قبول ٢٠ ثانية · الوقت 1+0 ثابت · يقبل الواردة القياسية · لا تحدي ثانٍ أثناء مباراة');
  now('بدأ البوت — يفتح بث أحداث Lichess ويبدأ البحث');
  void matchmake();
  let streamFailStreak = 0;
  while (running) {
    try {
      await stream('/api/stream/event', abort.signal, (e) => {
        streamFailStreak = 0;
        void (async () => {
          if (e.type === 'challenge') {
            const c = e.challenge as ChallengeLike & { challenger?: { name?: string; id?: string } };
            if ((c.challenger?.id ?? c.challenger?.name ?? '').toLowerCase() === me.toLowerCase()) {
              log(`📤 حدث Lichess: تحدينا الصادر ${c.id} مسجل عندهم الآن`);
              return;
            }
            log(`📥 وصل تحدي وارد: ${challengeText(c)} · رقم ${c.id}`);
            if (canAccept(c, realtimeGames.size > 0)) {
              try {
                await apiJson(`/api/challenge/${c.id}/accept`, form({}));
              } catch (err) {
                if (!isRateLimitError(err)) throw err;
                noteRateLimited();
                await sleep(Math.min(rateLimitedUntil - Date.now(), 65_000));
                if (!running) return;
                await apiJson(`/api/challenge/${c.id}/accept`, form({}));
              }
              log(`✅ قبل تحدي ${challengeText(c)} — تبدأ المباراة`);
            } else {
              await apiJson(`/api/challenge/${c.id}/decline`, form({ reason: 'generic' })).catch(() => undefined);
              log(`🚫 رفض تحدياً وارداً من ${challengeText(c)} — ${realtimeGames.size > 0 ? 'مباراة جارية الآن' : 'خارج السياسة (نوع/سرعة لا يلعبها المحرك)'}`);
            }
          } else if (e.type === 'challengeDeclined') {
            log(declineText(e));
            const id = String((e.challenge as { id?: string } | undefined)?.id ?? '');
            if (pending && pending.id === id) { const r = pending.resolve; pending = null; r('declined'); }
          } else if (e.type === 'challengeCanceled') {
            log(cancelText(e));
            const id = String((e.challenge as { id?: string } | undefined)?.id ?? '');
            if (pending && pending.id === id) { const r = pending.resolve; pending = null; r('declined'); }
          } else if (e.type === 'gameFinish') {
            const g = e.game as { id?: string; winner?: string; status?: { name?: string } };
            log(`🏁 حدث Lichess: انتهت مباراة ${g.id ?? ''} ${g.status?.name ?? ''}${g.winner ? ` — الفائز ${g.winner}` : ''}`);
          } else if (e.type === 'gameStart') {
            log('♟️ حدث Lichess: بدأت مباراة جديدة الآن');
            if (pending) { const r = pending.resolve; pending = null; r('accepted'); }
            const g = e.game as { id?: string; gameId?: string };
            const id = g.id ?? g.gameId ?? '';
            if (id && abort) void playGame(id, abort.signal);
          }
        })().catch((err) => log(`خطأ: ${String(err)}`));
      });
      if (running) { log('انتهى بث الأحداث — يعيد فتحه بعد ١٠ ثوانٍ'); await sleep(10_000); }
    } catch (err) {
      if (!running) break;
      streamFailStreak += 1;
      // lichess.org/api: after a 429 wait a full minute or longer.
      const wait = isRateLimitError(err)
        ? Math.min(5 * 60_000, 60_000 * 2 ** (streamFailStreak - 1))
        : Math.min(60_000, 10_000 * streamFailStreak);
      log(`انقطع البث، إعادة بعد ${Math.round(wait / 1000)} ثانية: ${String(err)}`);
      await sleep(wait);
    }
  }
}

function stop(): void {
  releaseLease();
  running = false;
  abort?.abort();
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
  $('startBtn').hidden = false;
  $('stopBtn').hidden = true;
  status('البوت متوقف.');
  log('⏹️ أُوقف البوت بأمرك — لا بحث ولا تحديات ولا قبول بعد الآن');
  now('البوت متوقف — اضغط تشغيل البوت');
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
  if (moves && moves !== lastChartMoves) {
    lastChartMoves = moves;
    const rows: string[] = [];
    for (let r = 0; r < 8; r++) rows.push(board.slice(r * 8, r * 8 + 8).join('') || '8');
    pushEvalPoint(materialBalance(rows.join('/'), livePerspective),
      `فارق القطع بعد ${moves.trim().split(/\s+/).length} نقلة`);
  }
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
    const live = ['blitz', 'bullet', 'rapid', 'classical']
      .map((k) => [k, perfs[k]?.rating] as const).find(([, v]) => typeof v === 'number');
    if (live && ratingPts[ratingPts.length - 1]?.v !== live[1]) {
      ratingName = ratingName || live[0];
      ratingPts.push({ t: Date.now(), v: live[1] as number, label: 'الآن' });
      if (chartMode === 'rating') drawChart();
    }
  } catch { /* next tick */ }
}
function pushEvalPoint(v: number, label: string): void {
  evalPts.push({ t: Date.now(), v, label });
  if (evalPts.length > 400) evalPts.shift();
  if (chartMode === 'eval') drawChart();
}

/** Real-time chart: redrawn on every move/eval and ticked every second. */
function drawChart(): void {
  const canvas = $<HTMLCanvasElement>('chart');
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  const W = canvas.width; const H = canvas.height;
  const pts = chartMode === 'eval' ? evalPts : ratingPts;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#16120F'; ctx.fillRect(0, 0, W, H);
  const badge = $('chartLive');
  if (badge) badge.textContent = `● مباشر ${new Date().toLocaleTimeString()}`;
  if (pts.length === 0) {
    ctx.fillStyle = '#C0A483'; ctx.font = '20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(chartMode === 'eval'
      ? 'بانتظار مباراة… يظهر التقييم هنا مع كل نقلة مباشرة'
      : 'لا بيانات تصنيف بعد', W / 2, H / 2);
    $('chartInfo').textContent = chartMode === 'eval'
      ? 'الرسم يتحرك لحظيًا أثناء المباراة: تقييم المحرك وفارق القطع من جهة البوت'
      : '';
    return;
  }
  const vals = pts.map((p) => p.v);
  let min = Math.min(...vals); let max = Math.max(...vals);
  if (chartMode === 'eval') { min = Math.min(min, -1); max = Math.max(max, 1); }
  const pad = Math.max((max - min) * 0.15, chartMode === 'eval' ? 0.5 : 10);
  min -= pad; max += pad;
  const X = (i: number) => pts.length === 1 ? W / 2 : 44 + i / (pts.length - 1) * (W - 64);
  const Y = (v: number) => H - 28 - (v - min) / (max - min) * (H - 56);
  // grid + axis labels
  ctx.strokeStyle = 'rgba(95,71,48,.55)'; ctx.lineWidth = 1;
  ctx.fillStyle = '#C0A483'; ctx.font = '13px sans-serif'; ctx.textAlign = 'left';
  for (let i = 0; i <= 4; i++) {
    const v = min + (max - min) * i / 4; const y = Y(v);
    ctx.beginPath(); ctx.moveTo(44, y); ctx.lineTo(W - 20, y); ctx.stroke();
    ctx.fillText(chartMode === 'eval' ? v.toFixed(1) : String(Math.round(v)), 4, y + 4);
  }
  // zero line for eval
  if (chartMode === 'eval' && min < 0 && max > 0) {
    ctx.strokeStyle = '#67A25D'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(44, Y(0)); ctx.lineTo(W - 20, Y(0)); ctx.stroke();
  }
  // area + line
  const last = pts[pts.length - 1]!;
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(X(i), Y(p.v)) : ctx.moveTo(X(i), Y(p.v)));
  ctx.strokeStyle = '#C0A483'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(X(pts.length - 1), H - 28); ctx.lineTo(X(0), H - 28); ctx.closePath();
  ctx.fillStyle = last.v >= (chartMode === 'eval' ? 0 : vals[0]!)
    ? 'rgba(103,162,93,.20)' : 'rgba(192,164,131,.14)';
  ctx.fill();
  // pulsing last point
  ctx.beginPath();
  ctx.arc(X(pts.length - 1), Y(last.v), chartPulse ? 8 : 5, 0, Math.PI * 2);
  ctx.fillStyle = '#67A25D'; ctx.fill();
  ctx.strokeStyle = '#E9DCC6'; ctx.lineWidth = 2; ctx.stroke();
  const fmt = (v: number) => chartMode === 'eval' ? `${v >= 0 ? '+' : ''}${v.toFixed(1)}` : String(Math.round(v));
  $('chartInfo').textContent = chartMode === 'eval'
    ? `الآن ${fmt(last.v)} · ${last.label} · ${pts.length} نقطة · الأعلى ${fmt(Math.max(...vals))} · الأدنى ${fmt(Math.min(...vals))}`
    : `${ratingName}: الآن ${fmt(last.v)} · الأدنى ${fmt(Math.min(...vals))} · الأعلى ${fmt(Math.max(...vals))} · يتحدث كل ٥ ثوانٍ`;
}

async function seedRatingChart(): Promise<void> {
  try {
    const data = await fetch(`${LICHESS}/api/user/${me || BOT_NAME}/rating-history`).then((r) => r.json()) as any[];
    const best = data.filter((d) => d.points?.length > 1).sort((a, b) => b.points.length - a.points.length)[0];
    if (best && ratingPts.length === 0) {
      ratingName = String(best.name ?? '');
      for (const p of best.points as number[][]) {
        ratingPts.push({ t: Date.UTC(p[0]!, p[1]!, p[2]!), v: p[3]!, label: ratingName });
      }
    }
  } catch { /* live points still arrive from stats */ }
  drawChart();
}
async function refreshLive(): Promise<void> {
  if (realtimeGames.size > 0) return; // local game already paints the board
  try {
    // Server-side proxy: browser polling of Lichess hit 429 and the
    // board froze while the 24/7 bot was playing. This always shows
    // the 24/7 bot's live game, even with the tab bot stopped.
    const d = await fetch(`/api/admin/bot-live?id=${encodeURIComponent(BOT_ID)}`)
      .then((r) => r.ok ? r.json() : null).catch(() => null) as any;
    const g = d?.game;
    if (!g?.id) {
      $('liveInfo').textContent = d?.error
        ? 'تعذّر جلب مباراة بوت 24/7 الآن — يعاد المحاولة تلقائياً'
        : 'لا مباراة مباشرة الآن لبوت 24/7';
      return;
    }
    const watch = $<HTMLAnchorElement>('watchGame');
    if (watch) { watch.hidden = false; watch.href = `${LICHESS}/${g.id}`; }
    $('liveInfo').textContent = `♟️ مباراة بوت 24/7 جارية الآن: ${g.players?.white?.user?.name ?? ''} ضد ${g.players?.black?.user?.name ?? ''} · ${g.speed ?? ''} · lichess.org/${g.id}`;
    livePerspective = (g.players?.white?.user?.name ?? '').toLowerCase() === BOT_NAME.toLowerCase() ? 'white' : 'black';
    if (g.fen) {
      paintBoard(boardFromFen(g.fen)); $('liveMoves').textContent = g.moves ?? '';
      const mv = String(g.moves ?? '');
      if (mv && mv !== lastChartMoves) {
        lastChartMoves = mv;
        pushEvalPoint(materialBalance(String(g.fen), livePerspective),
          `فارق القطع بعد ${mv.trim().split(/\s+/).length} نقلة`);
      }
    }
  } catch { /* next tick */ }
}

/* ---------- wiring ---------- */
async function loadBotsBar(): Promise<void> {
  try {
    const r = await fetch('/api/admin/bots', { headers: { accept: 'application/json' } });
    const d = await r.json() as { bots?: Array<{ id: string; name: string; username: string }> };
    const bar = $('botsBar');
    bar.replaceChildren(...(d.bots ?? []).map((b) => {
      const a = document.createElement('a');
      a.href = `?bot=${encodeURIComponent(b.id)}`;
      a.textContent = b.username ? `${b.name} (${b.username})` : b.name;
      a.className = b.id === BOT_ID ? 'bot-tab active' : 'bot-tab';
      return a;
    }));
  } catch { /* bar stays empty */ }
}
async function loadToken(): Promise<void> {
  try {
    const r = await fetch(`/api/admin/bots?id=${encodeURIComponent(BOT_ID)}`, { headers: { accept: 'application/json' } });
    const d = await r.json() as { bot?: { name: string; username: string }; token?: string };
    token = d.token ?? '';
    if (d.bot) {
      BOT_DISPLAY = d.bot.name;
      if (d.bot.username) BOT_NAME = d.bot.username;
      document.title = `لوحة ${BOT_DISPLAY} — شطرنج العرب`;
      $('dashTitle').textContent = `لوحة ${BOT_DISPLAY}`;
      const wp = $<HTMLAnchorElement>('watchProfile');
      wp.textContent = `صفحة ${BOT_DISPLAY} على Lichess`;
      if (BOT_NAME) wp.href = `${LICHESS}/@/${encodeURIComponent(BOT_NAME)}`;
    }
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
  $<HTMLSelectElement>('limitSel').value = String(OWNER_LIMIT_SEC);
  $<HTMLSelectElement>('incSel').value = String(OWNER_INC_SEC);
  paintBoard(boardFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  paintToggles();
  const setChartMode = (mode: 'eval' | 'rating'): void => {
    chartMode = mode;
    $('chartEvalBtn').setAttribute('aria-pressed', String(mode === 'eval'));
    $('chartRatingBtn').setAttribute('aria-pressed', String(mode === 'rating'));
    drawChart();
  };
  $('chartEvalBtn').addEventListener('click', () => setChartMode('eval'));
  $('chartRatingBtn').addEventListener('click', () => setChartMode('rating'));
  $('startBtn').addEventListener('click', () => void start().catch((e) => { status(String(e)); stop(); }));
  $('stopBtn').addEventListener('click', stop);
  $('autoStartBtn').addEventListener('click', () => {
    settings.autoStart = !settings.autoStart; save(); paintToggles();
    log(settings.autoStart ? 'التشغيل التلقائي مفعّل' : 'التشغيل التلقائي متوقف');
    if (settings.autoStart && token && !running) void start().catch((e) => status(String(e)));
  });
  $('aiBtn').addEventListener('click', () => {
    aiAuto = !aiAuto; settings.aiAuto = aiAuto; save(); paintToggles();
    log(aiAuto ? 'ذكاء Lichess مستوى 8 تلقائي ومتكرر' : 'أُوقف ذكاء Lichess التلقائي');
    if (aiAuto && running) void matchmake();
  });
  for (const id of ['limitSel', 'incSel']) $(id).addEventListener('change', () => {
    settings.limit = OWNER_LIMIT_SEC; settings.inc = OWNER_INC_SEC; // fixed 1+0
    save();
  });
  $('saveTokenBtn').addEventListener('click', () => void (async () => {
    const value = $<HTMLInputElement>('token').value.trim();
    if (!value) { status('الصق التوكن أولاً'); return; }
    const r = await fetch(`/api/admin/bots?id=${encodeURIComponent(BOT_ID)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json', 'x-ac-request': '1' },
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
    await fetch(`/api/admin/bots?id=${encodeURIComponent(BOT_ID)}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-ac-request': '1' }, body: JSON.stringify({ token: '' }) });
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

  $('addBotBtn').addEventListener('click', () => void (async () => {
    const name = $<HTMLInputElement>('newBotName').value.trim();
    const value = $<HTMLInputElement>('newBotToken').value.trim();
    if (!name || !value) { status('اكتب اسم البوت الجديد وتوكنه'); return; }
    const r = await fetch('/api/admin/bots', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-ac-request': '1' },
      body: JSON.stringify({ name, token: value }),
    });
    $<HTMLInputElement>('newBotToken').value = '';
    const d = await r.json().catch(() => ({})) as { bot?: { id: string; username: string }; error?: string };
    if (!r.ok || !d.bot) { status(`تعذّرت إضافة البوت: ${d.error ?? r.status}`); return; }
    location.search = `?bot=${encodeURIComponent(d.bot.id)}`; // its own panel
  })());
  await loadBotsBar();
  await loadToken();
  if (token) await checkAccount().catch((e) => log(String(e)));
  status(token ? 'جاهز' : 'احفظ التوكن مرة واحدة');
  void refreshStats(); void seedRatingChart(); void refreshLive(); drawChart();
  setInterval(() => void refreshStats(), 15_000);
  setInterval(() => void refreshLive(), 2_000);
  setInterval(() => { chartPulse = !chartPulse; drawChart(); paintNow(); }, 1_000);
  if (settings.autoStart && token) void start().catch((e) => status(String(e)));
}
void main();
