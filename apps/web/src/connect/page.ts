/**
 * /connect — owner-only control room. The Arab Engine (WASM, in this tab)
 * plays on Lichess through the official Bot API. No code, no commands:
 * unlock with the owner password, paste the bot token once (stored only
 * AES-GCM-encrypted on this device), press start. The tab must stay open
 * while the bot plays; closing it stops the bot.
 */
import { sealVault, openVault, type VaultData } from './vault.js';
import {
  canAccept, sideToMove, movetimeMs, parseOnlineBots, rankBots,
  declineText, cancelText, matchFormats, type ChallengeLike, type MatchFormat,
} from './bot.js';

const LICHESS = 'https://lichess.org';
const STORE_KEY = 'arab-chess-connect-vault-v1';
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let password = '';
let vault: VaultData | null = null;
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
const autoMatchOn = (): boolean => vault?.autoMatch !== false;

function log(msg: string): void {
  const el = $('log');
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString()} — ${msg}`;
  el.prepend(line);
  while (el.children.length > 80) el.lastChild?.remove();
}
function status(msg: string): void { $('status').textContent = msg; }

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${LICHESS}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${vault?.token ?? ''}`, ...(init.headers ?? {}) },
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

async function save(): Promise<void> {
  if (!vault || !password) return;
  localStorage.setItem(STORE_KEY, await sealVault(password, vault));
}

async function checkAccount(): Promise<void> {
  const acc = await apiJson('/api/account');
  me = String(acc.username ?? '');
  const perfs = (acc.perfs ?? {}) as Record<string, { rating?: number } | undefined>;
  myRatings = Object.fromEntries(
    Object.entries(perfs).map(([k, v]) => [k, v?.rating ?? 1500]));
  const title = String(acc.title ?? '');
  $('account').textContent = me
    ? `الحساب: ${me}${title === 'BOT' ? ' · BOT ✅' : ' · ليس BOT بعد'}`
    : 'لم يُعرف الحساب';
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
  log(`بدأت مباراة — المشاهدة: lichess.org/${gameId}`);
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
    const fen = initialFen === 'startpos'
      ? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' : initialFen;
    if (sideToMove(fen, moves) !== myColor) return;
    const remaining = Number(myColor === 'white' ? state.wtime : state.btime);
    const inc = Number(myColor === 'white' ? state.winc : state.binc) || 0;
    const best = await engine.bestMove(initialFen, moves, movetimeMs(remaining, inc));
    if (!best || best === '(none)' || !running) return;
    await apiJson(`/api/bot/game/${gameId}/move/${best}`, form({}));
    log(`لعب المحرك ${best}`);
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
      level: 8, 'clock.limit': vault?.limit ?? 180, 'clock.increment': vault?.inc ?? 2, color: 'random',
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
      const formats = matchFormats(vault?.limit ?? 180, vault?.inc ?? 2);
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
        const ranked = eligible.slice(0, 4);
        log(`بحث تلقائي (${fmt.label}): ${bots.length} بوتاً متصلاً، ${eligible.length} مؤهلاً بتصنيف 2600-3800، نجرّب الأقرب إلى 3800 أولاً`);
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
  if (running || !vault) return;
  await checkAccount();
  running = true;
  abort = new AbortController();
  $('startBtn').hidden = true;
  $('stopBtn').hidden = false;
  status('البوت شغال — يرسل تحديات للبوتات المتصلة بنفسه ويقبل الواردة. خَلِّ هذا التبويب مفتوحاً.');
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

/* ---------- wiring ---------- */
function showPanel(): void {
  $('lockPanel').hidden = true;
  $('panel').hidden = false;
  if (vault) {
    $<HTMLInputElement>('autoToggle').checked = vault.autoMatch !== false;
    $<HTMLSelectElement>('limitSel').value = String(vault.limit);
    $<HTMLSelectElement>('incSel').value = String(vault.inc);
    $('tokenState').textContent = vault.token ? 'التوكن محفوظ مشفراً على هذا الجهاز ✅' : 'لم يُحفظ توكن بعد';
  }
}

async function unlock(): Promise<void> {
  const pw = $<HTMLInputElement>('password').value;
  const raw = localStorage.getItem(STORE_KEY);
  try {
    if (raw) {
      vault = await openVault(pw, raw);
    } else {
      if (pw.length < 8) { status('كلمة السر ٨ أحرف على الأقل.'); return; }
      if (pw !== $<HTMLInputElement>('password2').value) { status('كلمتا السر غير متطابقتين.'); return; }
      vault = { token: '', acceptRated: false, limit: 180, inc: 2 };
    }
    password = pw;
    await save();
    showPanel();
    status('مفتوح. الصق توكن البوت مرة واحدة ثم اضغط تشغيل.');
    if (vault.token) await checkAccount().catch((e) => log(String(e)));
  } catch {
    status('كلمة السر غير صحيحة.');
  }
}

/**
 * Defence in depth behind the Pages Functions gate: when accounts are
 * activated, only a verified admin session may even see the lock panel
 * (the middleware already withholds this HTML; this covers static hosting
 * and stale caches). Before activation the page keeps working with the
 * owner-password lock alone, and says so.
 */
async function adminGate(): Promise<boolean> {
  let d: { configured?: boolean; signedIn?: boolean; role?: string | null };
  try {
    const r = await fetch('/api/session', { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(String(r.status));
    d = await r.json() as typeof d;
  } catch {
    status('الحسابات غير مفعّلة بعد؛ الحماية الحالية قفل كلمة سر المالك على هذا الجهاز فقط.');
    return true;
  }
  if (!d.configured) {
    status('الحسابات غير مفعّلة بعد؛ الحماية الحالية قفل كلمة سر المالك على هذا الجهاز فقط.');
    return true;
  }
  if (d.signedIn && d.role === 'admin') return true;
  document.querySelector('main')?.replaceChildren();
  const main = document.querySelector('main');
  if (main) {
    const h = document.createElement('h1');
    h.textContent = 'هذه الصفحة لمدير الموقع فقط';
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.href = '/novence';
    a.textContent = 'تسجيل دخول المدير';
    p.append(a);
    main.append(h, p);
  }
  return false;
}

function main(): void {
  void adminGate().then((ok) => { if (ok) wire(); });
}

function wire(): void {
  const hasVault = Boolean(localStorage.getItem(STORE_KEY));
  $('lockTitle').textContent = hasVault ? 'قفل صاحب الموقع' : 'أنشئ قفل صاحب الموقع';
  $('password2Wrap').hidden = hasVault;
  $('unlockBtn').addEventListener('click', () => void unlock());
  $('password').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') void unlock(); });

  $('saveTokenBtn').addEventListener('click', () => void (async () => {
    if (!vault) return;
    const token = $<HTMLInputElement>('token').value.trim();
    if (!token) { status('الصق التوكن أولاً.'); return; }
    vault.token = token;
    $<HTMLInputElement>('token').value = '';
    await save();
    showPanel();
    await checkAccount();
    status('حُفظ التوكن مشفراً. اضغط تشغيل البوت.');
  })().catch((e) => status(String(e))));

  $('upgradeBtn').addEventListener('click', () => void (async () => {
    if (!confirm('ترقية الحساب إلى BOT نهائية ولا رجعة، وبعدها الحساب للبوت فقط. متأكد؟')) return;
    await apiJson('/api/bot/account/upgrade', form({}));
    await checkAccount();
    log('رُقّي الحساب إلى BOT');
  })().catch((e) => status(String(e))));

  $('startBtn').addEventListener('click', () => void start().catch((e) => { status(String(e)); stop(); }));
  $('stopBtn').addEventListener('click', stop);
  $('lockBtn').addEventListener('click', () => { stop(); location.reload(); });
  $('wipeBtn').addEventListener('click', () => {
    if (!confirm('حذف التوكن والإعدادات المشفرة من هذا الجهاز نهائياً؟')) return;
    stop();
    localStorage.removeItem(STORE_KEY);
    location.reload();
  });

  const settings = (): void => {
    if (!vault) return;
    vault.autoMatch = $<HTMLInputElement>('autoToggle').checked;
    if (running && vault.autoMatch) void matchmake();
    vault.limit = Number($<HTMLSelectElement>('limitSel').value);
    vault.inc = Number($<HTMLSelectElement>('incSel').value);
    void save();
  };
  for (const id of ['autoToggle', 'limitSel', 'incSel']) $(id).addEventListener('change', settings);

  const aiBtn = $('challengeAiBtn');
  const paintAiBtn = (): void => {
    aiBtn.textContent = aiAuto
      ? 'ذكاء Lichess مستوى 8: تلقائي ومتكرر ✅ (اضغط للإيقاف)'
      : 'ذكاء Lichess مستوى 8: متوقف (اضغط للتشغيل التلقائي)';
  };
  paintAiBtn();
  aiBtn.addEventListener('click', () => {
    aiAuto = !aiAuto;
    paintAiBtn();
    log(aiAuto
      ? 'تحدي الذكاء مستوى 8 صار تلقائياً ومتكرراً بعد كل مباراة. تحذير: لا تشغّل هذا التبويب مع بوت 24/7 بنفس الوقت.'
      : 'أُوقف تحدي الذكاء التلقائي');
    if (aiAuto && running) void matchmake();
  });

  $('challengeBotBtn').addEventListener('click', () => void (async () => {
    if (!running) { status('شغّل البوت أولاً ثم تحدَّ بوتاً.'); return; }
    const name = $<HTMLInputElement>('botName').value.trim();
    if (!name) { status('اكتب اسم البوت.'); return; }
    const fmt: MatchFormat = { label: 'يدوي', speed: 'blitz', limit: vault?.limit ?? 180, inc: vault?.inc ?? 2 };
    if (!(await sendChallenge(name, true, fmt))) await sendChallenge(name, false, fmt);
  })().catch((e) => status(String(e))));
}

main();
