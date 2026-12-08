import type { Square, MoveResult, PieceType, Color } from '@arab-chess/chess-core';
import { GameSession, TIME_CONTROLS, timeControlById, type GameSetup, type GameResult } from '@arab-chess/game-controller';
import { StockfishWorkerEngine, LEVELS, levelById, chooseHumanMove, thinkDelayMs, type SearchInfo } from '@arab-chess/engine';
import {
  ChessView, isMobile, BOARDS, FINISHES, VENUES, venueById, formatClock,
  type Quality, type CameraView, type PieceCode, type VenueId,
} from '@arab-chess/render';
import { Sound } from './sound';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- settings

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(`arab-chess:${k}`); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(`arab-chess:${k}`, JSON.stringify(v)); } catch { /* storage may be blocked */ } },
  del(k: string) { try { localStorage.removeItem(`arab-chess:${k}`); } catch { /* ignore */ } },
};

const prefs = {
  quality: store.get<'auto' | Quality>('quality', 'auto'),
  sound: store.get('sound', true),
  ambience: store.get('ambience', true),
  haptics: store.get('haptics', true),
  hints: store.get('hints2', false),
  autoFlip: store.get('autoFlip', true),
  hud: store.get('showHud', false),
  venue: store.get<VenueId>('venue', 'study'),
  board: store.get('board', 'walnut'),
  finish: store.get('finish', 'heirloom'),
  setup: store.get<GameSetup & { colorChoice: 'w' | 'b' | 'r' }>('setup2', { mode: 'ai', humanColor: 'w', level: 3, tc: 'none', manualClock: false, colorChoice: 'w' }),
};
const savePref = (k: keyof typeof prefs, key = k as string) => store.set(key, prefs[k]);

// ---------------------------------------------------------------- state

let view = new ChessView();
const sound = new Sound();
let session: GameSession | null = null;
let engine: StockfishWorkerEngine | null = null;
let engineState: 'idle' | 'loading' | 'ready' | 'thinking' | 'error' = 'idle';
let engineError = '';
let lastInfo: SearchInfo | undefined;
let lastThinkMs = 0;
let busy = false; // an animation or engine reply is in flight
let gen = 0; // bumps on new game / take-back to drop stale engine replies
let screen: 'home' | 'game' = 'home';
let viewIdx = 0;
let pendingPromo: { from: Square; to: Square; drag: boolean } | null = null;
let fallbackNote = '';
let zeitnotSecond = -1;
let lastCheckFlash = 0;

const VIEWS: [CameraView, string][] = [['three-quarter', 'ثلاثي الأرباع'], ['eye', 'مستوى العين'], ['top', 'من الأعلى']];
const PIECE_AR: Record<string, string> = { k: 'الملك', q: 'الوزير', r: 'القلعة', b: 'الفيل', n: 'الحصان', p: 'البيدق' };

const haptic = (p: number | number[]) => { if (prefs.haptics) navigator.vibrate?.(p); };

// ---------------------------------------------------------------- helpers

const isAi = () => session?.setup.mode === 'ai';
const humanColor = (): Color => session?.setup.humanColor ?? 'w';
const aiColor = (): Color => (humanColor() === 'w' ? 'b' : 'w');
const sideName = (c: Color) => (c === 'w' ? 'الأبيض' : 'الأسود');

function playerName(c: Color): string {
  if (!session) return sideName(c);
  if (session.setup.mode === 'local') return sideName(c);
  if (c === humanColor()) return 'أنت';
  return `الكمبيوتر · ${levelById(session.setup.level).name}`;
}

function piecesMap(): Map<string, PieceCode> {
  const m = new Map<string, PieceCode>();
  if (!session) return m;
  for (const [sq, p] of session.game.pieces()) m.set(sq, `${p.color}${p.type}` as PieceCode);
  return m;
}

function kingSquare(color: Color): Square | null {
  for (const [sq, p] of session!.game.pieces()) if (p.type === 'k' && p.color === color) return sq;
  return null;
}

let toastTimer = 0;
function toast(text: string, ms = 2400) {
  const t = $('toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function setStatus(text: string, alert = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('alert', alert);
}

const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
const figurine = (san: string) => san.replace(/[KQRBN]/g, (c) => FIG[c] ?? c);

function reasonText(r: GameResult): string {
  return ({
    checkmate: 'كش مات', resign: 'بالاستسلام', stalemate: 'لا نقلة قانونية (Pat)', threefold: 'تكرار الوضع ثلاث مرات',
    'fifty-move': 'قاعدة الخمسين نقلة', 'insufficient-material': 'لا قطع كافية للمات', agreement: 'باتفاق الطرفين',
    timeout: 'انتهى الوقت', 'timeout-vs-insufficient': 'انتهى الوقت، والخصم لا يملك ما يكفي للمات',
  } as Record<string, string>)[r.reason] ?? r.reason;
}

// ---------------------------------------------------------------- persistence

function saveGame() { if (session) store.set('game', session.save()); }

// ---------------------------------------------------------------- UI: plates, strip, status

function updatePlates() {
  if (!session) return;
  const bottomColor: Color = session.setup.mode === 'local' ? viewSide : humanColor();
  const topColor: Color = bottomColor === 'w' ? 'b' : 'w';
  const running = session.clock.running;
  const turn = session.game.turn;
  for (const [id, c] of [['plateTop', topColor], ['plateBottom', bottomColor]] as const) {
    const el = $(id);
    const dot = el.querySelector('.dot')!; dot.className = `dot ${c}`;
    const nameEl = el.querySelector('.pname')!;
    const nm = playerName(c);
    const lv = session.setup.mode === 'ai' && c !== humanColor() ? levelById(session.setup.level) : null;
    nameEl.innerHTML = '';
    nameEl.append(lv ? `الكمبيوتر · ${lv.name}` : nm);
    if (lv) { const s = document.createElement('small'); s.textContent = lv.id === 8 ? '' : `≈${lv.approxElo}`; nameEl.append(s); }
    const ms = session.clock.timeLeft(c);
    const timeEl = el.querySelector('.ptime') as HTMLElement;
    timeEl.textContent = session.clock.timed ? formatClock(ms) : '';
    timeEl.hidden = !session.clock.timed;
    const low = ms != null && ms < Math.max(10000, session.clock.tc.initialMs * 0.1) && session.clock.timed;
    el.classList.toggle('turn', !session.over && (running ? running === c : turn === c));
    el.classList.toggle('low', !!low && !session.over);
    el.classList.toggle('critical', ms != null && ms < 10000 && running === c && !session.over);
    el.classList.toggle('thinking', engineState === 'thinking' && isAi() && c === aiColor());
  }
  view.setClockFace({ w: session.clock.timeLeft('w'), b: session.clock.timeLeft('b'), running: session.over ? null : running,
    flagged: session.result?.reason.startsWith('timeout') ? (session.result.winner === 'w' ? 'b' : session.result.winner === 'b' ? 'w' : running) : null });
}

function updateStrip() {
  const el = $('strip');
  el.replaceChildren();
  if (!session) return;
  const hist = session.game.history();
  const start = Math.max(0, hist.length - 4);
  for (let i = start; i < hist.length; i++) {
    const s = document.createElement('span');
    s.textContent = `${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}${figurine(hist[i]!)}`;
    if (i === hist.length - 1) s.className = 'last';
    el.append(s);
  }
  const list = $('moveList');
  list.replaceChildren();
  for (let i = 0; i < hist.length; i += 2) {
    const li = document.createElement('li');
    for (const j of [i, i + 1]) {
      const sp = document.createElement('span');
      sp.textContent = hist[j] ? figurine(hist[j]!) : '';
      if (j === hist.length - 1) sp.className = 'last';
      li.append(sp);
    }
    list.append(li);
  }
  list.scrollTop = list.scrollHeight;
}

function updateStatus() {
  if (!session) return setStatus('');
  const st = session.game.status();
  if (session.over) return setStatus(`انتهت المباراة: ${reasonText(session.result!)}`);
  if (session.awaitingPress && session.awaitingPress === humanColorForPress()) return setStatus('اضغط الساعة', true);
  if (st.kind === 'playing' && st.check) return setStatus('كِش!', true);
  if (engineState === 'loading' && isAi()) return setStatus('يتهيأ الخصم…');
  if (engineState === 'error' && isAi()) return setStatus(`تعذّر تشغيل المحرك: ${engineError}`, true);
  if (session.setup.mode === 'local') return setStatus('');
  setStatus('');
}

function humanColorForPress(): Color | null {
  if (!session) return null;
  return session.setup.mode === 'local' ? session.awaitingPress : humanColor();
}

function updateButtons() {
  const s = session;
  $<HTMLButtonElement>('undoBtn').disabled = !s || s.undoPlies() === 0 || busy && !(engineState === 'thinking');
  $<HTMLButtonElement>('resignBtn').disabled = !s || s.over;
  $<HTMLButtonElement>('offerBtn').disabled = !s || s.over || s.moves.length < 2;
  const clockBtn = $<HTMLButtonElement>('clockBtn');
  clockBtn.hidden = !s || !s.setup.manualClock || !s.clock.timed;
  clockBtn.classList.toggle('attention', !!s && !!s.awaitingPress && s.awaitingPress === humanColorForPress());
}

function refresh() {
  if (!session) return;
  const st = session.game.status();
  view.setCheck(st.kind === 'playing' && st.check ? kingSquare(session.game.turn) : st.kind === 'checkmate' ? kingSquare(session.game.turn) : null);
  updatePlates(); updateStrip(); updateStatus(); updateButtons();
}

// ---------------------------------------------------------------- moves

let viewSide: Color = 'w';

async function commitMove(from: Square, to: Square, promo: PieceType | undefined, drag: boolean) {
  if (!session) return;
  const r = session.play(from, to, promo);
  if (!r) { await view.setPosition(piecesMap()); return; }
  await showMove(r, drag);
}

async function showMove(r: MoveResult, fromGesture: boolean) {
  busy = true;
  updateButtons();
  if (r.captured) {
    if (fromGesture) sound.capture(view.pieceBody);
    else setTimeout(() => sound.capture(view.pieceBody), 330);
  }
  view.notePosition(piecesMap());
  await view.animateMove({ ...r, captureSquare: r.captureSquare }, fromGesture);
  busy = false;
  afterMove(r);
}

function afterMove(r: MoveResult) {
  if (!session) return;
  // Auto clock: the mover's hand slaps the button right after setting the piece down.
  if (!session.setup.manualClock && session.clock.timed && !session.over) {
    setTimeout(() => { view.pressClock(r.color); sound.clockPress(); }, 140);
  }
  if (session.setup.manualClock && isAi() && r.color === aiColor() && !session.over) {
    setTimeout(() => {
      if (session?.pressClock(r.color)) { view.pressClock(r.color); sound.clockPress(); refresh(); saveGame(); maybeEngineMove(); }
    }, 260 + Math.random() * 300);
  }
  const st = session.game.status();
  if (st.kind === 'playing' && st.check) {
    sound.check();
    haptic(r.color === humanColor() || session.setup.mode === 'local' ? 12 : [18, 60, 18]);
    lastCheckFlash = performance.now();
  }
  saveGame();
  refresh();
  if (session.over) { void endGame(session.result!); return; }
  if (session.setup.mode === 'local' && prefs.autoFlip && !session.setup.manualClock) flipTo(session.game.turn);
  maybeEngineMove();
}

function flipTo(c: Color) {
  viewSide = c;
  view.setOrientation(c, VIEWS[viewIdx]![0]);
  updatePlates();
}

function pressHumanClock() {
  if (!session || !session.awaitingPress) return;
  const who = session.awaitingPress;
  if (isAi() && who !== humanColor()) return;
  if (session.pressClock(who)) {
    view.pressClock(who); sound.clockPress(); haptic(10);
    refresh(); saveGame();
    if (session.setup.mode === 'local' && prefs.autoFlip) flipTo(session.game.turn);
    maybeEngineMove();
  }
}

// ---------------------------------------------------------------- engine

async function ensureEngine(): Promise<StockfishWorkerEngine | null> {
  if (engine) return engine;
  if (engineState === 'loading') return null;
  engineState = 'loading'; updateStatus();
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
  const s = session;
  if (!s || s.setup.mode !== 'ai' || !s.computerToMove || busy || screen !== 'game') return;
  if (s.setup.manualClock && s.awaitingPress) return; // the human has not pressed yet
  const e = await ensureEngine();
  if (!e || session !== s || !s.computerToMove || busy) return;
  const my = gen;
  engineState = 'thinking'; refresh();
  const lv = levelById(s.setup.level);
  const t0 = performance.now();
  // Clock-aware: never spend more than a sensible slice of the remaining time.
  const left = s.clock.timeLeft(s.game.turn);
  const inc = s.clock.tc.incrementMs;
  const budget = left == null ? Infinity : Math.max(60, left / 35 + inc * 0.7);
  const search = { ...lv.search, movetimeMs: Math.min(lv.search.movetimeMs ?? 1000, budget) };
  try {
    const legal = s.game.legalMovesUci();
    const res = await e.search(s.game.fen, search, (i) => { lastInfo = i; });
    lastThinkMs = res.elapsedMs;
    let move = res.bestMove;
    if (lv.human) {
      const cands = res.lines.map((l) => ({ move: l.pv[0] ?? '', scoreCp: l.scoreCp, mate: l.mate })).filter((c) => c.move);
      move = chooseHumanMove(lv, cands, legal) ?? move;
    }
    const last = s.lastMove;
    let delay = thinkDelayMs(lv, { legalCount: legal.length, ply: s.moves.length, recapture: !!last?.captured && move.slice(2, 4) === last.to });
    // A human under time pressure plays faster.
    if (left != null) delay = Math.min(delay, Math.max(0, left * 0.04));
    const wait = Math.max(0, delay - (performance.now() - t0));
    await new Promise((r) => setTimeout(r, wait));
    if (my !== gen || session !== s || s.over) return;
    engineState = 'ready';
    const r = s.playUci(move);
    if (r) await showMove(r, false); else refresh();
  } catch (err) {
    engineState = 'error'; engineError = (err as Error).message; refresh();
  }
}

function stopEngine() {
  gen++;
  engine?.stop();
  if (engineState === 'thinking') engineState = 'ready';
}

// ---------------------------------------------------------------- game flow

function startGame(setup: GameSetup) {
  stopEngine();
  closeSheets();
  busy = false;
  session = new GameSession(setup);
  store.del('game');
  view.reset();
  view.setPlayerNames(playerName('w'), playerName('b'));
  view.notePosition(piecesMap());
  viewSide = setup.mode === 'local' ? 'w' : setup.humanColor;
  enterGame();
  view.setOrientation(viewSide, VIEWS[viewIdx]![0]);
  saveGame();
  refresh();
  setTimeout(() => sound.place({ piece: 'k', board: view.boardSound, body: view.pieceBody, surface: 'board', force: 0.5 }), 200);
  if (setup.mode === 'ai') void ensureEngine();
  maybeEngineMove();
}

function enterGame() {
  screen = 'game';
  document.body.classList.remove('on-home');
  view.setShowcase(false);
  session?.clock.resume();
}

async function resumeGame() {
  if (!session) return;
  closeSheets();
  view.reset();
  await view.setPosition(piecesMap(), false);
  const lm = session.lastMove;
  view.markLastMove(lm?.from ?? null, lm?.to ?? null);
  view.setPlayerNames(playerName('w'), playerName('b'));
  view.notePosition(piecesMap());
  viewSide = session.setup.mode === 'local' ? (prefs.autoFlip ? session.game.turn : 'w') : humanColor();
  enterGame();
  view.setOrientation(viewSide, VIEWS[viewIdx]![0]);
  refresh();
  if (isAi()) void ensureEngine();
  maybeEngineMove();
}

function goHome() {
  closeSheets();
  stopEngine();
  if (session && !session.over) { session.clock.pause(); saveGame(); }
  screen = 'home';
  document.body.classList.add('on-home');
  view.clearSelection();
  view.setShowcase(true);
  updateHome();
}

async function endGame(r: GameResult) {
  stopEngine();
  saveGame();
  refresh();
  const s = session!;
  const mine = s.setup.mode === 'ai' ? humanColor() : null;
  const kind: 'win' | 'loss' | 'draw' = r.winner == null ? 'draw' : mine == null ? 'win' : r.winner === mine ? 'win' : 'loss';
  haptic(kind === 'loss' ? [40, 80, 40] : kind === 'win' ? [20, 50, 20, 50, 60] : 30);
  if (r.reason === 'checkmate' || r.reason === 'resign' || r.reason === 'timeout') {
    const loser: Color = r.winner === 'w' ? 'b' : 'w';
    setTimeout(() => sound.gameEnd(kind), r.reason === 'checkmate' ? 700 : 300);
    await new Promise((res) => setTimeout(res, r.reason === 'checkmate' ? 650 : 250));
    const kSq = kingSquare(loser);
    if (r.reason === 'checkmate' && kSq) view.focusSquare(kSq);
    await view.toppleKing(loser);
  } else {
    sound.gameEnd('draw');
  }
  await new Promise((res) => setTimeout(res, 1100));
  if (session !== s) return;
  showResult(r, kind);
}

function showResult(r: GameResult, kind: 'win' | 'loss' | 'draw') {
  const s = session!;
  const local = s.setup.mode === 'local';
  $('resultMark').textContent = kind === 'draw' ? '½' : r.winner === 'w' ? '♔' : '♚';
  $('resultTitle').textContent = kind === 'draw' ? 'تعادل'
    : local ? `فاز ${sideName(r.winner!)}`
    : kind === 'win' ? 'فزت!' : 'خسرت هذه المرة';
  $('resultText').textContent = reasonText(r);
  const mins = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  $('resultStats').textContent = `${Math.ceil(s.moves.length / 2)} نقلة · نحو ${mins} دقيقة${isAi() ? ` · ${levelById(s.setup.level).name}` : ''}`;
  openSheet('resultSheet');
}

async function undo() {
  if (!session) return;
  if (engineState === 'thinking') stopEngine();
  if (busy) return;
  const removed = session.undo();
  if (!removed.length) return;
  sound.ui();
  await view.setPosition(piecesMap());
  const lm = session.lastMove;
  view.markLastMove(lm?.from ?? null, lm?.to ?? null);
  view.notePosition(piecesMap());
  if (session.setup.mode === 'local' && prefs.autoFlip) flipTo(session.game.turn);
  saveGame();
  refresh();
  maybeEngineMove();
}

// ---------------------------------------------------------------- gestures

function bindGestures() {
  view.bindGestures({
    canPick(sq) {
      if (!session || busy || screen !== 'game') return false;
      const p = session.game.pieceAt(sq as Square);
      if (!p || !session.humanMayMove(p.color)) return false;
      if (session.setup.manualClock && session.awaitingPress) { toast('اضغط الساعة أولاً'); return false; }
      return true;
    },
    targets: (sq) => session?.game.legalTargets(sq as Square) ?? [],
    onPickUp(sq) {
      const p = session?.game.pieceAt(sq as Square);
      sound.lift(p?.type ?? 'p'); haptic(6);
      document.body.classList.remove('calm');
    },
    onDrop(speed) { haptic(Math.min(22, 8 + Math.round(speed * 0.4))); },
    onMove(from, to) {
      if (!session) return;
      const drag = view.lastGestureWasDrag;
      if (session.game.isPromotion(from as Square, to as Square)) {
        pendingPromo = { from: from as Square, to: to as Square, drag };
        openSheet('promoSheet');
        return;
      }
      void commitMove(from as Square, to as Square, undefined, drag);
    },
    onClockTap() { pressHumanClock(); },
  });
  view.onLand = (e) => {
    if (e.topple) { sound.topple(view.boardSound); return; }
    sound.place({ piece: e.code[1]!, board: view.boardSound, body: view.pieceBody, surface: e.surface, force: e.force });
  };
}

// ---------------------------------------------------------------- sheets

const SHEETS = ['setupSheet', 'gallerySheet', 'settingsSheet', 'moreSheet', 'movesSheet', 'promoSheet', 'confirmSheet', 'resultSheet'];
function openSheet(id: string) {
  for (const s of SHEETS) $(s).hidden = s !== id;
  $('scrim').hidden = false;
}
function closeSheets() {
  for (const s of SHEETS) $(s).hidden = true;
  $('scrim').hidden = true;
  if (pendingPromo) {
    // Promotion cancelled: the pawn goes back.
    pendingPromo = null;
    void view.setPosition(piecesMap());
  }
}

let confirmCb: (() => void) | null = null;
function confirm(title: string, text: string, yes: string, no: string, cb: () => void) {
  $('confirmTitle').textContent = title; $('confirmText').textContent = text;
  $('confirmYes').textContent = yes; $('confirmNo').textContent = no;
  confirmCb = cb;
  openSheet('confirmSheet');
}

function seg(id: string, value: string, onPick: (v: string) => void) {
  const el = $(id);
  const set = (v: string) => { for (const b of el.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === v); };
  set(value);
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b?.dataset.v) return;
    sound.ui(); set(b.dataset.v); onPick(b.dataset.v);
  };
}

function buildSetup() {
  const st = prefs.setup;
  const draft = { ...st };
  const refreshFields = () => {
    $('colorField').hidden = draft.mode === 'local';
    $('levelField').hidden = draft.mode === 'local';
  };
  seg('segMode', draft.mode, (v) => { draft.mode = v as 'ai' | 'local'; refreshFields(); });
  seg('segColor', draft.colorChoice, (v) => { draft.colorChoice = v as 'w' | 'b' | 'r'; });
  const levels = $('levels');
  levels.replaceChildren(...LEVELS.map((l) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<span></span><small></small>`;
    b.querySelector('span')!.textContent = l.name;
    b.querySelector('small')!.textContent = l.id === 8 ? 'Stockfish كامل' : `≈ ${l.approxElo}`;
    b.classList.toggle('on', l.id === draft.level);
    b.onclick = () => { sound.ui(); draft.level = l.id; for (const x of levels.children) x.classList.toggle('on', x === b); };
    return b;
  }));
  const times = $('times');
  const cat: Record<string, string> = { untimed: 'تأمّل بلا ساعة', bullet: 'رصاصة', blitz: 'خاطف', rapid: 'سريع', classical: 'كلاسيكي' };
  times.replaceChildren(...TIME_CONTROLS.map((t) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<span dir="ltr"></span><small></small>`;
    b.querySelector('span')!.textContent = t.id === 'none' ? '∞' : t.name;
    b.querySelector('small')!.textContent = cat[t.category]!;
    b.classList.toggle('on', t.id === (draft.tc ?? 'none'));
    b.onclick = () => { sound.ui(); draft.tc = t.id; for (const x of times.children) x.classList.toggle('on', x === b); };
    return b;
  }));
  const manual = $<HTMLInputElement>('manualClock');
  manual.checked = !!draft.manualClock;
  manual.onchange = () => { draft.manualClock = manual.checked; };
  const hints = $<HTMLInputElement>('hintsSetup');
  hints.checked = prefs.hints;
  hints.onchange = () => { prefs.hints = hints.checked; view.showHints = hints.checked; savePref('hints', 'hints2'); $<HTMLInputElement>('hints').checked = hints.checked; };
  refreshFields();
  $('startBtn').onclick = () => {
    const humanColor: Color = draft.colorChoice === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : draft.colorChoice;
    prefs.setup = { ...draft };
    store.set('setup2', prefs.setup);
    startGame({ mode: draft.mode, humanColor, level: draft.level, tc: draft.tc ?? 'none', manualClock: !!draft.manualClock && timeControlById(draft.tc).initialMs > 0 });
  };
}

let galleryTab: 'venue' | 'board' | 'finish' = 'venue';
function buildGallery() {
  seg('galleryTabs', galleryTab, (v) => { galleryTab = v as typeof galleryTab; renderCards(); });
  renderCards();
}
function renderCards() {
  const cards = $('cards');
  const items = galleryTab === 'venue' ? VENUES.map((v) => ({ id: v.id, name: v.name, desc: v.description, sw: v.swatch as string[] }))
    : galleryTab === 'board' ? BOARDS.map((b) => ({ id: b.id, name: b.name, desc: b.description, sw: b.swatch as string[] }))
    : FINISHES.map((f) => ({ id: f.id, name: f.name, desc: f.description, sw: f.swatch as string[] }));
  const current = galleryTab === 'venue' ? view.venueId : galleryTab === 'board' ? view.boardId : view.finishId;
  cards.replaceChildren(...items.map((it) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'card';
    b.classList.toggle('on', it.id === current);
    const sw = document.createElement('div'); sw.className = 'sw';
    for (const c of it.sw) { const i = document.createElement('i'); i.style.background = c; sw.append(i); }
    const name = document.createElement('b'); name.textContent = it.name;
    const desc = document.createElement('span'); desc.textContent = it.desc;
    b.append(sw, name, desc);
    b.onclick = () => {
      sound.ui();
      if (galleryTab === 'venue') { view.setVenue(it.id as VenueId); prefs.venue = it.id as VenueId; savePref('venue'); applyVenueSound(); }
      else if (galleryTab === 'board') { view.setBoard(it.id); prefs.board = it.id; savePref('board'); }
      else { view.setFinish(it.id); prefs.finish = it.id; savePref('finish'); }
      if (session) view.notePosition(piecesMap());
      updateHome();
      renderCards();
    };
    return b;
  }));
}

function applyVenueSound() {
  const v = venueById(view.venueId);
  sound.setVenue(v.reverb, v.ambience);
}

// ---------------------------------------------------------------- settings & PWA

let installEvent: (Event & { prompt(): Promise<void> }) | null = null;

function bindSettings() {
  const quality = $<HTMLSelectElement>('quality');
  quality.value = prefs.quality;
  quality.onchange = () => {
    prefs.quality = quality.value as typeof prefs.quality; savePref('quality');
    if (prefs.quality !== 'auto') view.setQuality(prefs.quality);
    lastAutoChange = performance.now();
  };
  const bindCheck = (id: string, key: 'sound' | 'ambience' | 'haptics' | 'hints' | 'autoFlip' | 'hud', storeKey: string, apply: (v: boolean) => void) => {
    const el = $<HTMLInputElement>(id);
    el.checked = prefs[key]; apply(prefs[key]);
    el.onchange = () => { prefs[key] = el.checked; store.set(storeKey, el.checked); apply(el.checked); };
  };
  bindCheck('sound', 'sound', 'sound', (v) => { sound.enabled = v; sound.setAmbience(prefs.ambience); });
  bindCheck('ambience', 'ambience', 'ambience', (v) => sound.setAmbience(v));
  bindCheck('haptics', 'haptics', 'haptics', () => undefined);
  bindCheck('hints', 'hints', 'hints2', (v) => { view.showHints = v; });
  bindCheck('autoFlip', 'autoFlip', 'autoFlip', () => undefined);
  bindCheck('hudToggle', 'hud', 'showHud', (v) => { $('hud').hidden = !v; });

  $('fullscreenBtn').onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => toast('ملء الشاشة غير متاح في هذا المتصفح'));
  };
  const lic = view.manifest.license;
  $('credits').textContent = `القطع: ${lic.attribution} (${lic.name}). الإضاءة: Venice Sunset من Poly Haven (CC0). المحرك: Stockfish 18 Lite (GPL-3.0). القاعات والرقع والأصوات مولّدة بالكود.`;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator as unknown as { standalone?: boolean }).standalone;
  $('iosNote').hidden = !ios;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as typeof installEvent;
    $('installBtn').hidden = false; $('installBtn2').hidden = false;
  });
  const install = async () => {
    if (!installEvent) { if (ios) toast('من زر المشاركة اختر «إضافة إلى الشاشة الرئيسية»', 4000); return; }
    await installEvent.prompt();
    installEvent = null;
    $('installBtn').hidden = true; $('installBtn2').hidden = true;
  };
  $('installBtn').onclick = install; $('installBtn2').onclick = install;
}

async function copyPgn() {
  if (!session) return;
  const pgn = session.pgn({ w: playerName('w'), b: playerName('b') });
  try { await navigator.clipboard.writeText(pgn); toast('نُسخت المباراة بصيغة PGN'); }
  catch { toast('تعذّر النسخ في هذا المتصفح'); }
}

function bindUi() {
  $('scrim').onclick = () => { if ($('resultSheet').hidden && $('promoSheet').hidden) closeSheets(); };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-close]')) b.onclick = () => { sound.ui(); closeSheets(); };
  $('newBtn').onclick = () => { sound.ui(); buildSetup(); openSheet('setupSheet'); };
  $('newBtn2').onclick = $('newBtn').onclick;
  $('resultNewBtn').onclick = $('newBtn').onclick;
  $('quickBtn').onclick = () => { sound.ui(); const s = prefs.setup; startGame({ mode: 'ai', humanColor: Math.random() < 0.5 ? 'w' : 'b', level: s.level, tc: '10+0', manualClock: false }); };
  $('resumeBtn').onclick = () => { sound.ui(); void resumeGame(); };
  $('rematchBtn').onclick = () => {
    if (!session) return;
    const s = session.setup;
    // Rematch: colours swap, as at a real board.
    startGame({ ...s, humanColor: s.mode === 'ai' ? (s.humanColor === 'w' ? 'b' : 'w') : s.humanColor });
  };
  $('reviewBtn').onclick = () => { closeSheets(); view.setCameraView(VIEWS[viewIdx]![0]); };
  $('galleryBtn').onclick = () => { sound.ui(); buildGallery(); openSheet('gallerySheet'); };
  $('galleryBtn2').onclick = $('galleryBtn').onclick;
  $('homeSettingsBtn').onclick = () => { sound.ui(); openSheet('settingsSheet'); };
  $('settingsBtn2').onclick = $('homeSettingsBtn').onclick;
  $('menuBtn').onclick = () => { sound.ui(); goHome(); };
  $('moreBtn').onclick = () => { sound.ui(); openSheet('moreSheet'); };
  $('movesBtn').onclick = () => { sound.ui(); updateStrip(); openSheet('movesSheet'); };
  $('copyPgnBtn').onclick = () => { void copyPgn(); closeSheets(); };
  $('copyPgnBtn2').onclick = () => void copyPgn();
  $('resultPgnBtn').onclick = () => void copyPgn();
  $('flipBtn').onclick = () => { closeSheets(); flipTo(viewSide === 'w' ? 'b' : 'w'); };
  $('viewBtn').onclick = () => {
    sound.ui();
    viewIdx = (viewIdx + 1) % VIEWS.length;
    view.setCameraView(VIEWS[viewIdx]![0]);
    toast(`المنظر: ${VIEWS[viewIdx]![1]}`, 1200);
  };
  $('undoBtn').onclick = () => void undo();
  $('clockBtn').onclick = () => pressHumanClock();
  $('resignBtn').onclick = () => {
    if (!session || session.over) return;
    const who = session.setup.mode === 'local' ? session.game.turn : humanColor();
    confirm('الاستسلام؟', session.setup.mode === 'local' ? `يستسلم ${sideName(who)} ويُطرح ملكه على الرقعة.` : 'سيُطرح ملكك على الرقعة وتنتهي المباراة.', 'أستسلم', 'أكمل اللعب', () => {
      const r = session!.resign(who);
      if (r) { saveGame(); void endGame(r); }
    });
  };
  $('offerBtn').onclick = () => {
    if (!session || session.over) return;
    if (session.setup.mode === 'local') {
      const to = session.game.turn === 'w' ? 'b' : 'w';
      confirm('عرض تعادل', `هل يقبل ${sideName(to)} التعادل؟`, 'نقبل التعادل', 'نكمل', () => { const r = session!.agreeDraw(); if (r) void endGame(r); });
      return;
    }
    // The computer judges the position from its own side, like a person would.
    const cp = lastInfo ? (lastInfo.mate != null ? (lastInfo.mate > 0 ? 9999 : -9999) : lastInfo.scoreCp ?? 0) : 0;
    const fromAi = session.game.turn === aiColor() ? cp : -cp;
    const accept = session.moves.length >= 30 && (Math.abs(fromAi) < 35 || fromAi < -180);
    if (accept) { toast('قبل الكمبيوتر التعادل'); const r = session.agreeDraw(); if (r) void endGame(r); }
    else toast(session.moves.length < 30 ? 'الكمبيوتر يفضّل أن يلعب أكثر قبل التعادل' : 'رفض الكمبيوتر التعادل', 2600);
  };
  $('confirmYes').onclick = () => { const cb = confirmCb; confirmCb = null; closeSheets(); cb?.(); };
  $('confirmNo').onclick = () => { confirmCb = null; closeSheets(); };
  for (const b of document.querySelectorAll<HTMLButtonElement>('#promoChoices button')) {
    b.onclick = () => {
      const p = pendingPromo; pendingPromo = null;
      closeSheets();
      if (p) void commitMove(p.from, p.to, b.dataset.p as PieceType, p.drag);
    };
  }
  $('promoCancel').onclick = () => closeSheets();

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') { closeSheets(); return; }
    if (!$('scrim').hidden || screen !== 'game') return;
    if (e.code === 'Space') { e.preventDefault(); pressHumanClock(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); void undo(); }
    else if (e.key.toLowerCase() === 'f') flipTo(viewSide === 'w' ? 'b' : 'w');
    else if (e.key.toLowerCase() === 'v') $('viewBtn').click();
  });

  // Mobile browsers start audio only after a gesture.
  const unlock = () => { sound.unlock(); applyVenueSound(); sound.setAmbience(prefs.ambience); };
  addEventListener('pointerdown', unlock, { once: true });
  addEventListener('keydown', unlock, { once: true });

  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    sound.suspend(hidden);
    if (!session || session.over) return;
    if (hidden) { session.clock.pause(); saveGame(); }
    else if (screen === 'game') session.clock.resume();
  });
  addEventListener('pagehide', () => saveGame());

  // Calm mode: chrome dims after 8 s without a touch, so the board owns the eye.
  let calmTimer = 0;
  const wakeChrome = () => { document.body.classList.remove('calm'); clearTimeout(calmTimer); calmTimer = window.setTimeout(() => document.body.classList.add('calm'), 8000); };
  addEventListener('pointerdown', wakeChrome); addEventListener('pointermove', wakeChrome, { passive: true });
  wakeChrome();
}

function updateHome() {
  const saved = session && !session.over && session.moves.length > 0;
  $('resumeBtn').hidden = !saved;
  if (saved) $('resumeBtn').textContent = `استكمل مباراتك (${Math.ceil(session!.moves.length / 2)} نقلة)`;
  const v = venueById(view.venueId);
  $('venueNote').textContent = `${v.name} · ${BOARDS.find((b) => b.id === view.boardId)?.name ?? ''} · ${FINISHES.find((f) => f.id === view.finishId)?.name ?? ''}`;
}

// ---------------------------------------------------------------- game loop (clock, zeitnot, HUD)

let lastAutoChange = 0;
let autoLowSince = 0;

function gameTick() {
  const s = session;
  if (!s || screen !== 'game') return;
  if (!s.over) {
    const flag = s.checkFlag();
    if (flag) { haptic([60, 40, 60]); void endGame(flag); return; }
  }
  updatePlates();
  // Time trouble: from 10 s, a restrained tick each second on the human's running clock.
  const running = s.clock.running;
  const mineRunning = running && !s.over && (s.setup.mode === 'local' || running === humanColor());
  const left = running ? s.clock.timeLeft(running) : null;
  if (mineRunning && left != null && left < 10000) {
    const sec = Math.ceil(left / 1000);
    if (sec !== zeitnotSecond) {
      zeitnotSecond = sec;
      sound.tick(1 - left / 10000);
      if (sec <= 5) haptic(8);
    }
  } else zeitnotSecond = -1;
  void lastCheckFlash;
}

const fpsEl = $('fps'), msEl = $('ms'), grid = $('hudgrid');
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

function updateHud() {
  const s = view.stats();
  if (!$('hud').hidden) {
    fpsEl.textContent = s.idle ? 'idle' : fmt(s.fps);
    fpsEl.className = s.idle ? 'good' : s.fps >= 55 ? 'good' : s.fps >= 40 ? 'warn' : 'bad';
    msEl.textContent = `${fmt(s.frameMs, 1)} ms (max ${fmt(s.worstMs, 0)})`;
    const eng = engineState === 'error' ? `error: ${engineError}` : engineState === 'loading' ? 'loading 7 MB…'
      : engineState === 'thinking' ? `thinking d${lastInfo?.depth ?? 0}` : engine ? 'ready' : 'idle';
    const evalTxt = lastInfo ? (lastInfo.mate != null ? `M${lastInfo.mate}` : `${((lastInfo.scoreCp ?? 0) / 100).toFixed(2)}`) : '–';
    const rows: [string, string][] = [
      ['backend', fallbackNote ? `${s.backend} (fallback)` : s.backend],
      ['quality', `${s.quality}${prefs.quality === 'auto' ? ' (auto)' : ''}${view.lite ? ' · lite' : ''}`],
      ['render', `${s.renderWidth}×${s.renderHeight}`],
      ['draws', fmt(s.drawCalls)],
      ['tris (frame)', fmt(s.triangles)],
      ['tris (pieces)', fmt(s.pieceTris)],
      ['textures', fmt(s.textures)],
      ['JS heap', s.jsHeapMb != null ? `${fmt(s.jsHeapMb)} / ${fmt(s.jsHeapLimitMb ?? 0)} MB` : 'n/a'],
      ['engine', eng],
      ['last search', lastInfo ? `d${lastInfo.depth} ${evalTxt} ${fmt(lastThinkMs)}ms` : '–'],
    ];
    grid.replaceChildren(...rows.flatMap(([k, v]) => {
      const a = document.createElement('span'); a.textContent = k;
      const b = document.createElement('span'); b.textContent = v; b.title = v;
      return [a, b];
    }));
  }
  // Adaptive quality: step down after 4 s of sustained low frame rate while actually rendering.
  const now = performance.now();
  if (prefs.quality === 'auto' && !s.idle && s.fps > 0 && now - lastAutoChange > 6000) {
    if (s.fps < 42) {
      autoLowSince ||= now;
      if (now - autoLowSince > 4000 && view.quality !== 'low') {
        view.setQuality(view.quality === 'high' ? 'medium' : 'low');
        lastAutoChange = now; autoLowSince = 0;
      }
    } else autoLowSince = 0;
  }
}

// ---------------------------------------------------------------- boot

function fail(err: unknown) {
  const msg = (err as Error)?.message ?? String(err);
  const noGl = /webgl|context/i.test(msg);
  $('loadText').textContent = noGl
    ? 'تعذّر تشغيل الرسوميات ثلاثية الأبعاد في هذا المتصفح. جرّب فتح الرابط في Chrome أو Safari مباشرة (لا من داخل تطبيق آخر)، وتأكد أن «تسريع الأجهزة» مفعّل، ثم أعد تحميل الصفحة.'
    : `تعذّر تشغيل الرسوميات: ${msg}`;
  console.error(err);
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const backend = params.get('gl') === 'webgl2' ? 'webgl2' : 'auto';
  const mobile = isMobile();
  const q: Quality | undefined = prefs.quality === 'auto' ? undefined : prefs.quality;
  const lite = params.get('model') === 'full' ? false : params.get('model') === 'lite' ? true : mobile || q === 'low' || q === 'medium';
  const labels: Record<string, string> = { hdri: 'الإضاءة…', pack: 'طقم القطع…', venue: 'نبني القاعة…' };
  const loadText = $('loadText'), loadBar = $('loadBar');
  const start = (b: 'auto' | 'webgl2') => view.init({
    canvas: $<HTMLCanvasElement>('c'),
    packUrl: new URL('packs/staunton-aswf', document.baseURI).href.replace(/\/$/, ''),
    hdrUrl: new URL('env/venice_sunset_1k.hdr', document.baseURI).href,
    meshoptDecoderUrl: new URL('vendor/meshopt_decoder.js', document.baseURI).href,
    backend: b, quality: q, lite,
    venue: prefs.venue, board: prefs.board, finish: prefs.finish,
    onProgress(label, loaded, total) {
      loadText.textContent = labels[label] ?? '…';
      const pct = label === 'pack' && total ? 15 + (loaded / total) * 70 : label === 'venue' ? 90 : label === 'pack' ? 40 : 10;
      loadBar.style.width = `${Math.min(96, pct)}%`;
      if (label === 'pack' && total) loadText.textContent = `${labels.pack} ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`;
    },
  });
  try {
    await start(backend);
  } catch (err) {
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
  view.showHints = prefs.hints;
  bindGestures();
  bindSettings();
  bindUi();
  // Resume where the player left off.
  const saved = GameSession.restore(store.get('game', null));
  if (saved) {
    session = saved;
    await view.setPosition(piecesMap(), false);
    const lm = saved.lastMove;
    view.markLastMove(lm?.from ?? null, lm?.to ?? null);
    view.notePosition(piecesMap());
  }
  updateHome();
  view.setShowcase(true);
  loadBar.style.width = '100%';
  $('loading').classList.add('done');
  setInterval(gameTick, 100);
  setInterval(updateHud, 500);
  // Warm the engine in the background so the first reply is quick.
  setTimeout(() => { if (prefs.setup.mode !== 'local') void ensureEngine(); }, 2500);
  if (params.has('play')) startGame({ mode: 'ai', humanColor: 'w', level: 3, tc: params.get('tc') ?? 'none', manualClock: false });
  (window as unknown as { __arabChess: unknown }).__arabChess = {
    view, get session() { return session; }, get engineState() { return engineState; },
    startGame, undo, goHome, move: (f: Square, t: Square, p?: PieceType) => commitMove(f, t, p, false), setVenue: (id: VenueId) => { view.setVenue(id); applyVenueSound(); },
  };
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => { void navigator.serviceWorker.register('./sw.js').catch(() => undefined); });
}

void boot();
