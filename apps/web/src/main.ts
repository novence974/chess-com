import { ChessGame, type Square, type MoveResult } from '@arab-chess/chess-core';
import { StockfishWorkerEngine, LEVELS, type SearchInfo } from '@arab-chess/engine';
import { ChessView, type Quality, type CameraView } from '@arab-chess/render';
import { Sound } from './sound';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const loadText = $('loadText');
const loadBar = $('loadBar');

type Mode = 'ai' | 'ai-black' | 'local';
const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(`arab-chess:${k}`); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(`arab-chess:${k}`, JSON.stringify(v)); } catch { /* storage may be blocked */ } },
};

const settings = {
  mode: store.get<Mode>('mode', 'ai'),
  level: store.get<number>('level', 3),
  quality: store.get<'auto' | Quality>('quality', 'auto'),
  hints: store.get<boolean>('hints', true),
  sound: store.get<boolean>('sound', true),
  hud: store.get<boolean>('hud', true),
};

const game = new ChessGame();
let view = new ChessView();
const sound = new Sound();
let engine: StockfishWorkerEngine | null = null;
let engineState: 'loading' | 'ready' | 'thinking' | 'error' | 'idle' = 'idle';
let engineError = '';
let lastInfo: SearchInfo | undefined;
let lastThinkMs = 0;
let busy = false; // an animation or engine reply is in flight
let gen = 0; // bumps on new game to drop stale engine replies

const human = () => (settings.mode === 'ai-black' ? 'b' : 'w');
const isHumanTurn = () => settings.mode === 'local' || game.turn === human();

function setStatus(text: string) { statusEl.textContent = text; }

function describeStatus(): string {
  const s = game.status();
  if (s.kind === 'checkmate') return s.winner === 'w' ? 'كش مات. فاز الأبيض' : 'كش مات. فاز الأسود';
  if (s.kind === 'draw') {
    const why = { stalemate: 'لا نقلة قانونية', threefold: 'تكرار ثلاثي', 'fifty-move': 'قاعدة الخمسين نقلة', 'insufficient-material': 'قطع غير كافية' }[s.reason];
    return `تعادل (${why})`;
  }
  const side = game.turn === 'w' ? 'الأبيض' : 'الأسود';
  if (engineState === 'thinking') return 'الكمبيوتر يفكر…';
  return `${s.check ? 'كش! ' : ''}دور ${side}${settings.mode !== 'local' && isHumanTurn() ? ' (أنت)' : ''}`;
}

function kingSquare(color: 'w' | 'b'): Square | null {
  for (const [sq, p] of game.pieces()) if (p.type === 'k' && p.color === color) return sq;
  return null;
}

function refresh() {
  const s = game.status();
  view.setCheck(s.kind === 'playing' && s.check ? kingSquare(game.turn) : s.kind === 'checkmate' ? kingSquare(game.turn) : null);
  setStatus(describeStatus());
}

async function applyMove(r: MoveResult, fromGesture: boolean) {
  busy = true;
  const animation = view.animateMove({ ...r, captureSquare: r.captureSquare }, fromGesture);
  if (!fromGesture) setTimeout(() => sound.place(r.captured ? 1.2 : 0.9, !!r.captured), 400);
  else if (r.captured) setTimeout(() => sound.capture(), 120);
  await animation;
  busy = false;
  refresh();
  if (settings.mode === 'local' && game.status().kind === 'playing') view.setOrientation(game.turn);
  maybeEngineMove();
}

// ---------------------------------------------------------------- engine

async function ensureEngine(): Promise<StockfishWorkerEngine | null> {
  if (engine) return engine;
  if (engineState === 'loading') return null;
  engineState = 'loading';
  const e = new StockfishWorkerEngine({ scriptUrl: new URL('engine/stockfish-18-lite-single.js', document.baseURI).href });
  try {
    await e.init();
    engine = e; engineState = 'ready';
  } catch (err) {
    engineState = 'error'; engineError = (err as Error).message;
    console.error('[arab-chess] engine failed', err);
  }
  refresh();
  if (engine) maybeEngineMove();
  return engine;
}

async function maybeEngineMove() {
  if (settings.mode === 'local' || isHumanTurn() || game.status().kind !== 'playing' || busy) return;
  const e = await ensureEngine();
  if (!e) return;
  const my = gen;
  engineState = 'thinking'; refresh();
  const lv = LEVELS[settings.level - 1] ?? LEVELS[2]!;
  const t0 = performance.now();
  try {
    const res = await e.search(game.fen, lv, (i) => { lastInfo = i; });
    lastThinkMs = res.elapsedMs;
    // Human-feeling pause: never answer in under ~0.6 s.
    const wait = Math.max(0, 600 - (performance.now() - t0));
    await new Promise((r) => setTimeout(r, wait));
    if (my !== gen) return;
    engineState = 'ready';
    const r = game.moveUci(res.bestMove);
    if (r) await applyMove(r, false); else refresh();
  } catch (err) {
    engineState = 'error'; engineError = (err as Error).message; refresh();
  }
}

// ---------------------------------------------------------------- gestures

function bindGestures() {
  view.bindGestures({
    canPick(sq) {
      if (busy || game.status().kind !== 'playing' || !isHumanTurn()) return false;
      const p = game.pieceAt(sq as Square);
      return !!p && p.color === game.turn;
    },
    targets: (sq) => game.legalTargets(sq as Square),
    onPickUp() { sound.lift(); navigator.vibrate?.(8); },
    onDrop(speed) { sound.place(Math.min(1.6, 0.6 + speed * 0.04), false); navigator.vibrate?.(14); },
    onMove(from, to) {
      const r = game.move(from as Square, to as Square, 'q');
      if (!r) return;
      // Drag already put the piece on its square; a tap-to-move still needs the flight.
      void applyMove(r, view.lastGestureWasDrag);
    },
  });
}

// ---------------------------------------------------------------- HUD

const hud = $('hud');
const fpsEl = $('fps');
const msEl = $('ms');
const grid = $('hudgrid');
let autoLowSince = 0;
let lastAutoChange = 0;

function fmt(n: number, d = 0) { return n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }); }

function updateHud() {
  const s = view.stats();
  fpsEl.textContent = fmt(s.fps);
  fpsEl.className = s.fps >= 55 ? 'good' : s.fps >= 40 ? 'warn' : 'bad';
  msEl.textContent = `${fmt(s.frameMs, 1)} ms (max ${fmt(s.worstMs, 0)})`;
  const eng = engineState === 'error' ? `error: ${engineError}`
    : engineState === 'loading' ? 'loading 7 MB…'
    : engineState === 'thinking' ? `thinking d${lastInfo?.depth ?? 0}`
    : engine ? 'ready' : 'idle (loads on demand)';
  const evalTxt = lastInfo ? (lastInfo.mate != null ? `M${lastInfo.mate}` : `${((lastInfo.scoreCp ?? 0) / 100).toFixed(2)}`) : '–';
  const rows: [string, string][] = [
    ['backend', fallbackNote ? `${s.backend} (fallback)` : s.backend],
    ['quality', `${s.quality}${settings.quality === 'auto' ? ' (auto)' : ''}`],
    ['render', `${s.renderWidth}×${s.renderHeight}`],
    ['draws', fmt(s.drawCalls)],
    ['tris', fmt(s.triangles)],
    ['textures', fmt(s.textures)],
    ['JS heap', s.jsHeapMb != null ? `${fmt(s.jsHeapMb)} / ${fmt(s.jsHeapLimitMb ?? 0)} MB` : 'n/a on this browser'],
    ['engine', eng],
    ['last search', lastInfo ? `d${lastInfo.depth} ${evalTxt} ${fmt(lastThinkMs)}ms` : '–'],
    ['nps', lastInfo?.nps ? fmt(lastInfo.nps) : '–'],
  ];
  grid.replaceChildren(...rows.flatMap(([k, v]) => {
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('span'); b.textContent = v; b.title = v;
    return [a, b];
  }));

  // Adaptive quality: drop one tier after 4 s under 45 fps; never climbs back by itself.
  const now = performance.now();
  if (settings.quality === 'auto' && s.fps > 0 && now - lastAutoChange > 6000) {
    if (s.fps < 45) {
      autoLowSince ||= now;
      if (now - autoLowSince > 4000 && view.quality !== 'low') {
        view.setQuality(view.quality === 'high' ? 'medium' : 'low');
        lastAutoChange = now; autoLowSince = 0;
      }
    } else autoLowSince = 0;
  }
}

// ---------------------------------------------------------------- UI

function bindUi() {
  const views: [CameraView, string][] = [['three-quarter', 'ثلاثي الأرباع'], ['eye', 'مستوى العين'], ['top', 'علوي']];
  let vi = 0;
  $('view').addEventListener('click', () => {
    vi = (vi + 1) % views.length;
    view.setCameraView(views[vi]![0]);
    $('view').textContent = `المنظر: ${views[vi]![1]}`;
  });
  $('new').addEventListener('click', newGame);

  const sheet = $('settings');
  const btn = $('settingsBtn');
  const toggle = (open: boolean) => { sheet.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', () => toggle(sheet.hidden));
  $('closeSettings').addEventListener('click', () => toggle(false));

  const level = $<HTMLSelectElement>('level');
  level.innerHTML = LEVELS.map((l, i) => `<option value="${i + 1}">المستوى ${l.label}${i === 0 ? ' (مبتدئ)' : i === LEVELS.length - 1 ? ' (الأقوى)' : ''}</option>`).join('');
  level.value = String(settings.level);
  level.addEventListener('change', () => { settings.level = Number(level.value); store.set('level', settings.level); });

  const mode = $<HTMLSelectElement>('mode');
  mode.value = settings.mode;
  mode.addEventListener('change', () => { settings.mode = mode.value as Mode; store.set('mode', settings.mode); newGame(); });

  const quality = $<HTMLSelectElement>('quality');
  quality.value = settings.quality;
  quality.addEventListener('change', () => {
    settings.quality = quality.value as typeof settings.quality; store.set('quality', settings.quality);
    if (settings.quality !== 'auto') view.setQuality(settings.quality);
    lastAutoChange = performance.now();
  });

  const hints = $<HTMLInputElement>('hints');
  hints.checked = settings.hints; view.showHints = settings.hints;
  hints.addEventListener('change', () => { settings.hints = hints.checked; view.showHints = hints.checked; store.set('hints', hints.checked); });

  const snd = $<HTMLInputElement>('sound');
  snd.checked = settings.sound; sound.enabled = settings.sound;
  snd.addEventListener('change', () => { settings.sound = snd.checked; sound.enabled = snd.checked; store.set('sound', snd.checked); });

  const hudT = $<HTMLInputElement>('hudToggle');
  hudT.checked = settings.hud; hud.hidden = !settings.hud;
  hudT.addEventListener('change', () => { settings.hud = hudT.checked; hud.hidden = !hudT.checked; store.set('hud', hudT.checked); });

  const lic = view.manifest.license;
  $('credits').textContent = `القطع والرقعة: ${lic.attribution} (${lic.name}). الإضاءة: Venice Sunset من Poly Haven (CC0). محرك الشطرنج: Stockfish 18 Lite (GPL-3.0).`;

  // Unlock audio on the first touch (mobile browsers require a gesture).
  addEventListener('pointerdown', () => sound.unlock(), { once: true });
}

function newGame() {
  gen++;
  engine?.stop();
  if (engineState === 'thinking') engineState = 'ready';
  busy = false;
  game.reset();
  view.reset();
  lastInfo = undefined;
  view.setOrientation(settings.mode === 'ai-black' ? 'b' : 'w');
  refresh();
  maybeEngineMove();
}

// ---------------------------------------------------------------- boot

let fallbackNote = '';
function fail(err: unknown) {
  loadText.textContent = `تعذّر تشغيل الرسوميات: ${(err as Error).message}`;
  console.error(err);
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const backend = params.get('gl') === 'webgl2' ? 'webgl2' : 'auto';
  const labels: Record<string, string> = { hdri: 'الإضاءة الواقعية (HDRI)…', pack: 'طقم القطع والرقعة…' };
  const start = (b: 'auto' | 'webgl2') => view.init({
    canvas: $<HTMLCanvasElement>('c'),
    packUrl: new URL('packs/staunton-aswf', document.baseURI).href.replace(/\/$/, ''),
    hdrUrl: new URL('env/venice_sunset_1k.hdr', document.baseURI).href,
    backend: b,
    quality: settings.quality === 'auto' ? undefined : settings.quality,
    onProgress(label, loaded, total) {
      loadText.textContent = labels[label] ?? '…';
      const pct = label === 'pack' && total ? 15 + (loaded / total) * 80 : label === 'pack' ? 40 : 10;
      loadBar.style.width = `${Math.min(95, pct)}%`;
      if (label === 'pack' && total) loadText.textContent = `${labels.pack} ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`;
    },
  });
  try {
    await start(backend);
  } catch (err) {
    // Guaranteed fallback: if anything fails on WebGPU, rebuild on a fresh canvas with WebGL2.
    if (view.backend === 'WebGPU') {
      console.warn('[arab-chess] WebGPU failed, retrying on WebGL2', err);
      try { view.engine?.dispose(); } catch { /* already lost */ }
      const old = $<HTMLCanvasElement>('c');
      const fresh = old.cloneNode(false) as HTMLCanvasElement;
      old.replaceWith(fresh);
      view = new ChessView();
      fallbackNote = 'WebGPU failed here, running on WebGL2';
      try { await start('webgl2'); } catch (err2) { return fail(err2); }
    } else return fail(err);
  }
  loadBar.style.width = '100%';
  $('loading').classList.add('done');
  bindGestures();
  bindUi();
  newGame();
  setInterval(updateHud, 500);
  // Warm the engine in the background so the first reply is quick.
  setTimeout(() => { if (settings.mode !== 'local') void ensureEngine(); }, 1500);
  (window as unknown as { __arabChess: unknown }).__arabChess = { view, game, get engineState() { return engineState; } };
}

void boot();
