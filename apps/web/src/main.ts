/**
 * «شطرنج العرب» app shell: one game controller, two views (instant 2D board, 3D table on
 * demand), the free learning hub and Lichess online play. The 3D engine is never part of
 * the first download: 2D starts at once and works even where 3D graphics cannot.
 */
import { premoveTargets, fenError, parsePgn, START_FEN, type Square, type MoveResult, type PieceType, type Color } from '@arab-chess/chess-core';
import { GameSession, TIME_CONTROLS, timeControlById, type GameSetup, type GameResult } from '@arab-chess/game-controller';
import { UciWorkerEngine, createArabEngine, LEVELS, levelById, levelName, chooseHumanMove, thinkDelayMs, type SearchInfo } from '@arab-chess/engine';
import { VENUES, venueById, formatClock, type VenueId } from '@arab-chess/render/catalog';
import { Sound } from './sound';
import { gpuReport, BoardHost, type BoardMode } from './board/host';
import { buildThemePicker } from './board/theme-picker';
import type { CameraView, GestureHandlers, PieceCode } from './board/types';
import { t, applyStatic, setLanguage, getLanguage, onLanguageChange, type Key } from './i18n';
import { LearnPanel, type Activity, type LearnCtx } from './learn/ctx';
import { dueCards } from '@arab-chess/coach';
import { loadCards, recordAnswer } from './coach/memory-store';
// Learning modules (puzzles, openings, analysis) load on demand, not in the first download.
type PuzzleCat = 'mix' | 'mate1' | 'mate2' | 'mate3' | 'fork' | 'pin' | 'skewer' | 'discovered' | 'sacrifice' | 'hanging' | 'backrank' | 'deflection' | 'endgame';
const PUZZLE_CATS: readonly PuzzleCat[] = ['mix', 'mate1', 'mate2', 'mate3', 'fork', 'pin', 'skewer', 'discovered', 'sacrifice', 'hanging', 'backrank', 'deflection', 'endgame'];
import { newId, saveRecord, getRecord, allRecords, gameFingerprint, isDuplicateGame, playerKey, type GameRecord } from './profile/archive';
import { ACTIVE_PERSON_KEY, activePersonName } from './profile/profiles';

import { LichessClient, LichessError, type GameFull, type GameState, type AccountEvent } from './online/lichess';
import { ArabServerClient, readServerToken, tcFromId, tcId, type ServerMessage, type ServerConn } from './online/arab-server';
import { resolveGameServer } from './online/game-server.ts';
import { badgeText, loadChatPrefs, onIncoming, POPUP_MS, type ChatPrefs } from './online/chat-notify';
import { initAccount, type AccountApi } from './account/account-ui.ts';
import { migrateSessionTokens } from './token-storage.ts';

// Tokens live in sessionStorage now; pull any legacy localStorage copies in (and delete
// them) before anything reads a token.
migrateSessionTokens();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const isMobile = () => matchMedia('(pointer: coarse)').matches;

// ---------------------------------------------------------------- settings

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(`arab-chess:${k}`); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(`arab-chess:${k}`, JSON.stringify(v)); } catch { /* storage may be blocked */ } },
  del(k: string) { try { localStorage.removeItem(`arab-chess:${k}`); } catch { /* ignore */ } },
  has(k: string) { try { return localStorage.getItem(`arab-chess:${k}`) != null; } catch { return false; } },
};

type Quality = 'low' | 'medium' | 'high';
// Players who already used the 3D table keep it; new players start on the instant 2D board.
const returning = store.has('venue') || store.has('game') || store.has('setup2');
const prefs = {
  quality: store.get<'auto' | Quality>('quality', 'auto'),
  sound: store.get('sound', true),
  ambience: store.get('ambience', true),
  sfxLevel: store.get('sfxLevel', 0.85),
  ambLevel: store.get('ambLevel', 0.45),
  haptics: store.get('haptics', true),
  hints: store.get('hints2', false),
  autoFlip: store.get('autoFlip', true),
  hud: store.get('showHud', false),
  venue: store.get<VenueId>('venue', 'study'),
  board: store.get('board', 'walnut'),
  finish: store.get('finish', 'boxwood'),
  boardMode: store.get<BoardMode>('boardMode', '2d'), // fast 2D first; 3D only when explicitly chosen
  theme2d: store.get('theme2d', 'green'),
  coords: store.get('coords', true),
  premove: store.get('premove', true),
  anim2d: store.get('anim2d', true),
  quickTc: store.get('quickTc', '10+0'),
  chat: loadChatPrefs(store.get<unknown>('chat', null)),
  setup: store.get<GameSetup & { colorChoice: 'w' | 'b' | 'r' }>('setup2', { mode: 'ai', humanColor: 'w', level: 3, tc: 'none', manualClock: false, colorChoice: 'w' }),
};

// ---------------------------------------------------------------- state

const host = new BoardHost($('board2d'));
const sound = new Sound();
const lichess = new LichessClient();
const panel = new LearnPanel();
let session: GameSession | null = null;
let engine: UciWorkerEngine | null = null;
let engineState: 'idle' | 'loading' | 'ready' | 'thinking' | 'error' = 'idle';
let engineError = '';
let lastInfo: SearchInfo | undefined;
let lastThinkMs = 0;
let busy = false;
let gen = 0;
let screen: 'home' | 'game' | 'learn' = 'home';
let activity: Activity | null = null;
let viewIdx = 0;
let pendingPromo: { from: Square; to: Square; drag: boolean } | null = null;
let premove: { from: Square; to: Square } | null = null;
let zeitnotSecond = -1;
let openingName = '';
interface PlayerInfo { name: string; title?: string; rating?: number }

let online: {
  /** Which service runs the game: our own server or Lichess. */
  via: 'arab' | 'lichess';
  id: string; color: Color; abort: AbortController; names: { w: string; b: string };
  /** Name parts for the plates: a Latin handle is shown in its own LTR box, the rating apart. */
  info: { w: PlayerInfo; b: PlayerInfo };
  serverMoves: string[]; status: string; drawAsked: boolean; chat: { u: string; text: string }[]; gone?: number;
} | null = null;

/** Player names, for each player's own page (سجل اللاعبين). */
const names = {
  // The active person chosen on the player page wins, so games are never filed under somebody else.
  me: activePersonName(store.get('nameMe', 'أنا')),
  w: store.get('nameW', 'لاعب الأبيض'),
  b: store.get('nameB', 'لاعب الأسود'),
};

const VIEWS: [CameraView, Key][] = [['three-quarter', 'view.threeQuarter'], ['eye', 'view.eye'], ['top', 'view.top']];
const haptic = (p: number | number[]) => { if (prefs.haptics) navigator.vibrate?.(p); };

// ---------------------------------------------------------------- helpers

const isAi = () => session?.setup.mode === 'ai';
const isOnline = () => session?.setup.mode === 'online';
const humanColor = (): Color => session?.setup.humanColor ?? 'w';
const aiColor = (): Color => (humanColor() === 'w' ? 'b' : 'w');
const sideName = (c: Color) => (c === 'w' ? t('white') : t('black'));

function playerName(c: Color): string {
  if (!session) return sideName(c);
  if (session.setup.mode === 'local') return sideName(c);
  if (session.setup.mode === 'online') return online?.names[c] ?? sideName(c);
  if (c === humanColor()) return t('game.you');
  return t('game.computerLevel', { name: levelName(levelById(session.setup.level), getLanguage()) });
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
  const el = $('toast');
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, ms);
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
    checkmate: t('reason.checkmate'), resign: t('reason.resign'), stalemate: t('reason.stalemate'), threefold: t('reason.threefold'),
    'fifty-move': t('reason.fifty'), 'insufficient-material': t('reason.material'), agreement: t('reason.agreement'),
    timeout: t('reason.timeout'), 'timeout-vs-insufficient': t('reason.timeoutMaterial'),
  } as Record<string, string>)[r.reason] ?? r.reason;
}

function saveGame() { if (session && !isOnline()) store.set('game', session.save()); }

// ---------------------------------------------------------------- plates, strip, status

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
    const lv = session.setup.mode === 'ai' && c !== humanColor() ? levelById(session.setup.level) : null;
    nameEl.replaceChildren();
    const info = session.setup.mode === 'online' ? online?.info[c] : undefined;
    const label = document.createElement('span'); label.className = 'pn';
    const extra = document.createElement('small'); extra.className = 'pr';
    if (info) {
      // Lichess handles are Latin: isolate them so the RTL bar never reorders or clips the start.
      label.dir = 'ltr';
      if (info.title) { const tt = document.createElement('b'); tt.className = 'ptitle'; tt.textContent = info.title; label.append(tt, ' '); }
      label.append(info.name);
      label.title = info.name;
      if (info.rating) { extra.dir = 'ltr'; extra.textContent = String(info.rating); }
    } else {
      label.textContent = lv ? t('game.computerLevel', { name: levelName(lv, getLanguage()) }) : playerName(c);
      if (lv && lv.id !== 8) extra.textContent = `≈${lv.approxElo}`;
    }
    nameEl.append(label);
    if (extra.textContent) nameEl.append(extra);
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
  host.setClockFace({ w: session.clock.timeLeft('w'), b: session.clock.timeLeft('b'), running: session.over ? null : running,
    flagged: session.result?.reason.startsWith('timeout') ? (session.result.winner === 'w' ? 'b' : session.result.winner === 'b' ? 'w' : running) : null });
}

function updateStrip() {
  const el = $('strip');
  el.replaceChildren();
  if (!session) return;
  const hist = session.game.history();
  const offset = session.game.startFen.split(' ')[1] === 'b' ? 1 : 0;
  const start = Math.max(0, hist.length - 4);
  for (let i = start; i < hist.length; i++) {
    const s = document.createElement('span');
    const k = i + offset;
    s.textContent = `${k % 2 === 0 ? `${k / 2 + 1}. ` : ''}${figurine(hist[i]!)}`;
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
  const side = $('sideMoves');
  side.replaceChildren(...list.cloneNode(true).childNodes);
  side.scrollTop = side.scrollHeight;
  $('openingLabel').textContent = openingName;
}

function updateStatus() {
  if (!session) return setStatus('');
  const st = session.game.status();
  if (session.over) return setStatus(t('game.over', { reason: reasonText(session.result!) }));
  if (online?.gone != null) return setStatus(t('on.opponentGone', { s: online.gone }), true);
  if (session.awaitingPress && session.awaitingPress === humanColorForPress()) return setStatus(t('game.pressClock'), true);
  if (st.kind === 'playing' && st.check) return setStatus(t('game.check'), true);
  if (premove) return setStatus(t('game.premoveSet', { move: `${premove.from}-${premove.to}` }));
  if (engineState === 'loading' && isAi()) return setStatus(t('game.opponentReady'));
  if (engineState === 'error' && isAi()) return setStatus(t('game.engineFail', { msg: engineError }), true);
  setStatus('');
}

function humanColorForPress(): Color | null {
  if (!session) return null;
  return session.setup.mode === 'local' ? session.awaitingPress : humanColor();
}

function updateButtons() {
  const s = session;
  $<HTMLButtonElement>('undoBtn').disabled = !s || s.undoPlies() === 0 || busy && !(engineState === 'thinking');
  $<HTMLButtonElement>('undoBtn').hidden = !!s && s.setup.mode === 'online';
  $<HTMLButtonElement>('chatBtn').hidden = !s || s.setup.mode !== 'online' || online?.via !== 'lichess';
  $<HTMLButtonElement>('resignBtn').disabled = !s || s.over;
  const resignLabel = $('resignBtn').querySelector('span')!;
  resignLabel.textContent = isOnline() && s && s.moves.length < 2 ? t('on.abort') : t('game.resign');
  $<HTMLButtonElement>('offerBtn').disabled = !s || s.over || s.moves.length < 2;
  const clockBtn = $<HTMLButtonElement>('clockBtn');
  clockBtn.hidden = !s || !s.setup.manualClock || !s.clock.timed;
  clockBtn.classList.toggle('attention', !!s && !!s.awaitingPress && s.awaitingPress === humanColorForPress());
  $<HTMLButtonElement>('viewBtn').hidden = !host.is3d;
  $<HTMLButtonElement>('analyzeBtn').hidden = !s || s.moves.length === 0;
}

function refresh() {
  if (!session) return;
  const st = session.game.status();
  host.setCheck(st.kind === 'playing' && st.check ? kingSquare(session.game.turn) : st.kind === 'checkmate' ? kingSquare(session.game.turn) : null);
  updatePlates(); updateStrip(); updateStatus(); updateButtons();
}

let openingTimer = 0;
function updateOpening() {
  if (!session) return;
  const s = session;
  if (s.moves.length > 30) return;
  // Defer the ECO book (660KB) to idle time: naming the opening must never compete
  // with the clock, the engine, or the first paint.
  clearTimeout(openingTimer);
  openingTimer = window.setTimeout(() => {
    const run = () => void import('./learn/classify').then(({ classify }) => classify(s.game.startFen, s.game.historyUci()))
      .then((c) => { if (c && session === s) { openingName = t('game.opening', { name: `${c.eco} · ${c.name}` }); $('openingLabel').textContent = openingName; } })
      .catch(() => undefined);
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 4000 }); else run();
  }, 1200);
}

// ---------------------------------------------------------------- moves

let viewSide: Color = 'w';

async function commitMove(from: Square, to: Square, promo: PieceType | undefined, drag: boolean) {
  if (!session) return;
  const r = session.play(from, to, promo);
  if (!r) { await host.setPosition(piecesMap()); return; }
  if (isOnline()) void sendOnlineMove(r.uci);
  await showMove(r, drag);
}

async function showMove(r: MoveResult, fromGesture: boolean) {
  busy = true;
  updateButtons();
  if (r.captured) {
    if (fromGesture || !host.is3d) sound.capture(host.pieceBody);
    else setTimeout(() => sound.capture(host.pieceBody), 330);
  }
  host.notePosition(piecesMap());
  await host.animateMove({ ...r }, fromGesture);
  // The 2D board does not report landings: give it the placement sound here.
  if (!host.is3d) sound.place({ piece: r.piece, board: 'wood', body: 'wood', surface: 'board', force: r.captured ? 1.1 : 0.85 });
  busy = false;
  afterMove(r);
}

function afterMove(r: MoveResult) {
  if (!session) return;
  if (!session.setup.manualClock && session.clock.timed && !session.over) {
    setTimeout(() => { host.pressClock(r.color); if (host.is3d) sound.clockPress(); }, 140);
  }
  if (session.setup.manualClock && isAi() && r.color === aiColor() && !session.over) {
    setTimeout(() => {
      if (session?.pressClock(r.color)) { host.pressClock(r.color); sound.clockPress(); refresh(); saveGame(); maybeEngineMove(); }
    }, 260 + Math.random() * 300);
  }
  const st = session.game.status();
  if (st.kind === 'playing' && st.check) {
    sound.check();
    haptic(r.color === humanColor() || session.setup.mode === 'local' ? 12 : [18, 60, 18]);
  }
  saveGame();
  refresh();
  if (session.moves.length <= 30) updateOpening();
  if (session.over) { void endGame(session.result!); return; }
  if (session.setup.mode === 'local' && prefs.autoFlip && !session.setup.manualClock) flipTo(session.game.turn);
  // The opponent just moved: play the queued premove at once.
  if (premove && session.setup.mode !== 'local' && r.color !== humanColor()) { setTimeout(playPremove, 0); return; }
  maybeEngineMove();
}

function playPremove() {
  const p = premove;
  clearPremove(false);
  if (!p || !session || !session.humanMayMove(humanColor())) return;
  if (!session.game.legalTargets(p.from).includes(p.to)) { toast(t('game.premoveOff'), 1200); return; }
  const promo: PieceType | undefined = session.game.isPromotion(p.from, p.to) ? 'q' : undefined;
  void commitMove(p.from, p.to, promo, false);
}

function clearPremove(render = true) {
  premove = null;
  host.setPremove(null, null);
  if (render) updateStatus();
}

function flipTo(c: Color) {
  viewSide = c;
  host.setOrientation(c, VIEWS[viewIdx]![0]);
  updatePlates();
}

function pressHumanClock() {
  if (!session || !session.awaitingPress) return;
  const who = session.awaitingPress;
  if (isAi() && who !== humanColor()) return;
  if (session.pressClock(who)) {
    host.pressClock(who); sound.clockPress(); haptic(10);
    refresh(); saveGame();
    if (session.setup.mode === 'local' && prefs.autoFlip) flipTo(session.game.turn);
    maybeEngineMove();
  }
}

// ---------------------------------------------------------------- engine

async function ensureEngine(): Promise<UciWorkerEngine | null> {
  if (engine) return engine;
  if (engineState === 'loading') { while (engineState === 'loading') await new Promise((r) => setTimeout(r, 100)); return engine; }
  engineState = 'loading'; updateStatus();
  const e = createArabEngine(document.baseURI);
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
  if (s.setup.manualClock && s.awaitingPress) return;
  const e = await ensureEngine();
  if (!e || session !== s || !s.computerToMove || busy || screen !== 'game') return;
  const my = gen;
  engineState = 'thinking'; refresh();
  const lv = levelById(s.setup.level);
  const t0 = performance.now();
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

function startGame(setup: GameSetup, moves: string[] = []) {
  stopEngine();
  leaveActivity();
  closeSheets();
  clearPremove(false);
  busy = false;
  if (online && setup.mode !== 'online') stopOnline();
  session = new GameSession(setup);
  for (const m of moves) if (!session.playUci(m)) break;
  openingName = '';
  if (setup.mode !== 'online') store.del('game');
  host.reset();
  host.setPlayerNames(playerName('w'), playerName('b'));
  viewSide = setup.mode === 'local' ? session.game.turn : setup.humanColor;
  enterGame();
  if (prefs.boardMode === '3d') void want3d().then(() => { updateModeButtons(); onHostSwitch(); });
  void resyncGame();
  saveGame();
  updateOpening();
  setTimeout(() => sound.place({ piece: 'k', board: host.boardSound, body: host.pieceBody, surface: 'board', force: 0.5 }), 200);
  if (setup.mode === 'ai') void ensureEngine();
  maybeEngineMove();
}

/** Redraw the game on whichever view is active (mode switch, resume). Game state is untouched. */
async function resyncGame() {
  if (!session) return;
  host.setOrientation(viewSide, VIEWS[viewIdx]![0]);
  await host.setPosition(piecesMap(), false);
  const lm = session.lastMove;
  host.markLastMove(lm?.from ?? null, lm?.to ?? null);
  host.setPlayerNames(playerName('w'), playerName('b'));
  host.notePosition(piecesMap());
  host.setPremove(premove?.from ?? null, premove?.to ?? null);
  host.setArrows([]);
  refresh();
}

function enterGame() {
  screen = 'game';
  document.body.classList.remove('on-home', 'in-learn');
  document.body.classList.add('in-game');
  setNavActive('play');
  host.setShowcase(false);
  session?.clock.resume();
  layoutSoon();
}

async function resumeGame() {
  if (!session) return;
  closeSheets();
  leaveActivity();
  viewSide = session.setup.mode === 'local' ? (prefs.autoFlip ? session.game.turn : 'w') : humanColor();
  enterGame();
  await resyncGame();
  updateOpening();
  if (isAi()) void ensureEngine();
  maybeEngineMove();
}

function goHome() {
  closeSheets();
  stopEngine();
  leaveActivity();
  if (session && !session.over && !isOnline()) { session.clock.pause(); saveGame(); }
  screen = 'home';
  document.body.classList.add('on-home');
  document.body.classList.remove('in-game', 'in-learn');
  host.clearSelection();
  host.setArrows([]);
  host.setShowcase(true);
  setNavActive('play');
  updateHome();
  layoutSoon();
}

// ---------------------------------------------------------------- player archive

let reviewEngine: UciWorkerEngine | null = null;
let reviewQueue: Promise<void> = Promise.resolve();
let lastRecord: { id: string; player: string } | null = null;

/** Save a finished game to the players' archive with all its values, then review it in the background. */
const archivedSessions = new WeakSet<object>();
async function archiveGame(s: GameSession, r: GameResult): Promise<void> {
  if (s.moves.length < 2 || archivedSessions.has(s)) return;
  archivedSessions.add(s);
  const mode = s.setup.mode;
  let recNames: { w: string; b: string };
  let humans: Color[];
  let owners: Partial<Record<Color, string>>;
  if (mode === 'local') { recNames = { w: names.w, b: names.b }; humans = ['w', 'b']; owners = { ...recNames }; }
  else if (mode === 'online' && online) {
    // Keep both real online names; file the game under the active local person.
    recNames = { ...online.names }; humans = [online.color]; owners = { [online.color]: names.me };
  } else {
    const hc = humanColor();
    const bot = `محرك العرب · ${levelById(s.setup.level).name}`;
    recNames = hc === 'w' ? { w: names.me, b: bot } : { w: bot, b: names.me };
    humans = [hc]; owners = { [hc]: names.me };
  }
  const tc = timeControlById(s.setup.tc);
  const startFen = s.setup.fen ?? START_FEN;
  const moves = s.game.historyUci();
  const rec: GameRecord = {
    id: newId(), names: recNames, humans, owners, mode,
    level: mode === 'ai' ? s.setup.level : undefined, levelName: mode === 'ai' ? levelById(s.setup.level).name : undefined,
    startFen, moves, sans: s.game.history(),
    result: { score: r.score, winner: r.winner, reason: r.reason, reasonText: reasonText(r) },
    startedAt: s.startedAt, endedAt: Date.now(),
    tc: tc.id, tcName: tc.id === 'none' ? 'بلا ساعة' : tc.name,
    spentMs: s.stamps.map((x) => x.spentMs),
    status: 'pending',
  };
  rec.fingerprint = gameFingerprint(rec);
  try {
    if (isDuplicateGame(await allRecords(), rec.fingerprint)) return;
  } catch { /* archive read unavailable; save below still guards by id */ }
  try { const { classify } = await import('./learn/classify'); const c = await classify(startFen, moves); if (c) rec.opening = `${c.eco} · ${c.name}`; } catch { /* book unavailable offline */ }
  try { await saveRecord(rec); } catch (err) { console.warn('[arab-chess] archive unavailable', err); return; }
  const me = humans[0]!;
  lastRecord = { id: rec.id, player: owners[me] ?? recNames[me] };
  $('playerPageBtn').hidden = false;
  // Review one game at a time with a second engine, so a new game is never slowed by it.
  reviewQueue = reviewQueue.then(async () => {
    try {
      if (!reviewEngine) { reviewEngine = createArabEngine(document.baseURI); await reviewEngine.init(); }
      const fresh = await getRecord(rec.id);
      if (!fresh || fresh.status !== 'pending') return;
      const { reviewGame } = await import('./profile/review');
      await reviewGame(fresh, reviewEngine, { movetimeMs: matchMedia('(max-width: 700px)').matches ? 200 : 300 });
      await saveRecord(fresh);
    } catch (err) { console.warn('[arab-chess] review failed', err); }
  });
}

function openPlayerPage() {
  sound.ui();
  const q = lastRecord ? `?${new URLSearchParams({ p: playerKey(lastRecord.player), g: lastRecord.id })}` : '';
  location.href = `./player${q}`;
}

async function endGame(r: GameResult) {
  stopEngine();
  clearPremove(false);
  saveGame();
  refresh();
  const s = session!;
  $('playerPageBtn').hidden = true;
  void archiveGame(s, r);
  const mine = s.setup.mode === 'local' ? null : humanColor();
  const kind: 'win' | 'loss' | 'draw' = r.winner == null ? 'draw' : mine == null ? 'win' : r.winner === mine ? 'win' : 'loss';
  haptic(kind === 'loss' ? [40, 80, 40] : kind === 'win' ? [20, 50, 20, 50, 60] : 30);
  if (r.reason === 'checkmate' || r.reason === 'resign' || r.reason === 'timeout') {
    const loser: Color = r.winner === 'w' ? 'b' : 'w';
    setTimeout(() => sound.gameEnd(kind), r.reason === 'checkmate' ? 700 : 300);
    await new Promise((res) => setTimeout(res, r.reason === 'checkmate' ? 650 : 250));
    const kSq = kingSquare(loser);
    if (r.reason === 'checkmate' && kSq) host.focusSquare(kSq);
    await host.toppleKing(loser);
  } else {
    sound.gameEnd('draw');
  }
  await new Promise((res) => setTimeout(res, 1100));
  if (session !== s || screen !== 'game') return;
  showResult(r, kind);
}

function showResult(r: GameResult, kind: 'win' | 'loss' | 'draw') {
  const s = session!;
  const local = s.setup.mode === 'local';
  $('resultMark').textContent = kind === 'draw' ? '½' : r.winner === 'w' ? '♔' : '♚';
  $('resultTitle').textContent = kind === 'draw' ? t('game.draw') : local ? t('result.wonSide', { side: sideName(r.winner!) }) : kind === 'win' ? t('result.win') : t('result.lose');
  $('resultText').textContent = reasonText(r);
  const mins = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  $('resultStats').textContent = t('result.stats', { moves: Math.ceil(s.moves.length / 2), mins }) + (isAi() ? ` · ${levelName(levelById(s.setup.level), getLanguage())}` : '');
  $('rematchBtn').hidden = isOnline();
  openSheet('resultSheet');
}

async function undo() {
  if (!session || isOnline()) return;
  if (engineState === 'thinking') stopEngine();
  if (busy) return;
  const removed = session.undo();
  if (!removed.length) return;
  clearPremove(false);
  sound.ui();
  await host.setPosition(piecesMap());
  const lm = session.lastMove;
  host.markLastMove(lm?.from ?? null, lm?.to ?? null);
  host.notePosition(piecesMap());
  if (session.setup.mode === 'local' && prefs.autoFlip) flipTo(session.game.turn);
  saveGame();
  refresh();
  maybeEngineMove();
}

function analyseCurrent() {
  if (!session) return;
  const s = session;
  openAnalysis({ startFen: s.game.startFen, moves: s.game.historyUci(), names: { w: playerName('w'), b: playerName('b') }, orientation: s.setup.mode === 'local' ? 'w' : humanColor() });
}

// ---------------------------------------------------------------- gestures

const gameGestures: GestureHandlers = {
  canPick(sq) {
    if (!session || busy || screen !== 'game') return false;
    const p = session.game.pieceAt(sq as Square);
    if (!p || !session.humanMayMove(p.color)) return false;
    if (session.setup.manualClock && session.awaitingPress) { toast(t('game.pressFirst')); return false; }
    if (premove) clearPremove();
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
    const drag = host.lastGestureWasDrag;
    if (session.game.isPromotion(from as Square, to as Square)) {
      pendingPromo = { from: from as Square, to: to as Square, drag };
      openSheet('promoSheet');
      return;
    }
    void commitMove(from as Square, to as Square, undefined, drag);
  },
  onClockTap() { pressHumanClock(); },
  canPremove(sq) {
    if (!prefs.premove || !session || session.over || session.setup.mode === 'local' || screen !== 'game') return false;
    const p = session.game.pieceAt(sq as Square);
    return !!p && p.color === humanColor() && session.game.turn !== humanColor();
  },
  premoveTargets: (sq) => (session ? premoveTargets(session.game.pieces(), sq as Square) : []),
  onPremove(from, to) {
    premove = { from: from as Square, to: to as Square };
    host.setPremove(from, to);
    haptic(6);
    updateStatus();
    // The reply may already have arrived while the piece was in the hand.
    if (session && session.humanMayMove(humanColor()) && !busy) playPremove();
  },
  onPremoveCancel() { clearPremove(); },
};

function bindGestures() {
  // One dispatcher: the active learning activity, otherwise the game.
  const route = <K extends keyof GestureHandlers>(k: K) => ((...a: unknown[]) => {
    const h = (screen === 'learn' && activity ? activity.gestures : gameGestures) as GestureHandlers;
    const fn = h[k] as ((...x: unknown[]) => unknown) | undefined;
    return fn?.(...a);
  }) as NonNullable<GestureHandlers[K]>;
  host.bindGestures({
    canPick: (sq) => !!route('canPick')(sq),
    targets: (sq) => (route('targets')(sq) as string[] | undefined) ?? [],
    onMove: route('onMove'), onPickUp: route('onPickUp'), onDrop: route('onDrop'), onClockTap: route('onClockTap'),
    canPremove: (sq) => !!route('canPremove')(sq),
    premoveTargets: (sq) => (route('premoveTargets')(sq) as string[] | undefined) ?? [],
    onPremove: route('onPremove'), onPremoveCancel: route('onPremoveCancel'),
  });
  host.onLand = (e) => {
    if (e.topple) { sound.topple(host.boardSound); return; }
    sound.place({ piece: e.code[1]!, board: host.boardSound, body: host.pieceBody, surface: e.surface, force: e.force });
  };
}

// ---------------------------------------------------------------- 2D / 3D

let loading3dToast = false;
function show3dProgress(pct: number) {
  const pill = $('load3d');
  pill.hidden = pct >= 100;
  $('load3dText').textContent = t('mode.loading3d', { pct: Math.round(pct) });
  $<HTMLSpanElement>('load3dBar').style.width = `${pct}%`;
}

/** Load 3D (once) and switch to it. Game state and clocks keep running meanwhile. */
async function want3d(): Promise<boolean> {
  if (host.state3d === 'failed') { toast(t('mode.failed3d'), 4200); return false; }
  if (!host.v3) {
    show3dProgress(2);
    const forceGl2 = new URLSearchParams(location.search).get('gl') === 'webgl2';
    const v = await host.load3d({
      canvas: $<HTMLCanvasElement>('c'), onProgress: (p) => show3dProgress(p),
      quality: prefs.quality === 'auto' ? undefined : prefs.quality,
      venue: prefs.venue, board: prefs.board, finish: prefs.finish, forceWebgl2: forceGl2, plain: new URLSearchParams(location.search).get('plain') === '1',
    });
    $('load3d').hidden = true;
    if (!v) {
      prefs.boardMode = '2d'; store.set('boardMode', '2d');
      toast(`${t('mode.failed3d')} ${t('mode.failed3dHint')}`, 9000);
      console.error('[arab-chess] 3D error:', host.error3d);
      updateModeButtons();
      return false;
    }
    applyVenueSound();
    if (loading3dToast) toast(t('mode.ready3d'), 1400);
  }
  if (prefs.boardMode !== '3d') return false; // the player changed their mind while it loaded
  host.setMode('3d');
  return true;
}

async function setBoardMode(mode: BoardMode, remember = true) {
  prefs.boardMode = mode;
  if (remember) store.set('boardMode', mode);
  updateModeButtons();
  if (mode === '3d') { loading3dToast = true; await want3d(); }
  else host.setMode('2d');
  updateModeButtons();
  layoutSoon();
}

function updateModeButtons() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('.mode-toggle')) {
    b.textContent = host.mode === '3d' ? '2D' : '3D';
    b.title = t('mode.toggle');
    b.classList.toggle('busy', host.state3d === 'loading');
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#segBoardMode button, #segBoardMode2 button')) b.classList.toggle('on', b.dataset.v === prefs.boardMode);
  updateButtons();
}

function onHostSwitch() {
  host.setShowcase(screen === 'home');
  if (screen === 'game') void resyncGame();
  else if (screen === 'learn' && activity) void activity.resync();
  else { void host.syncAll(session ? piecesMap() : startPieces()); host.setShowcase(true); }
  host.showHints = prefs.hints || screen === 'learn';
  applyVenueSound();
  updateHome();
  layoutSoon();
}

function startPieces(): Map<string, PieceCode> {
  const m = new Map<string, PieceCode>();
  const back = 'rnbqkbnr';
  for (let f = 0; f < 8; f++) {
    const file = 'abcdefgh'[f]!;
    m.set(`${file}1`, `w${back[f]}` as PieceCode); m.set(`${file}2`, 'wp');
    m.set(`${file}8`, `b${back[f]}` as PieceCode); m.set(`${file}7`, 'bp');
  }
  return m;
}

// ---------------------------------------------------------------- layout

/**
 * Size the 2D board to the free space between the chrome. On wide screens the site navigation takes the right edge,
 * the panel (play panel, moves and tools, or the lesson) the left, and in a 2D game the two clocks sit on the board's
 * top and bottom edges, so their room is reserved here and their place is handed to CSS as --bx, --by and --bs.
 */
function layout() {
  const wide = innerWidth >= 900 && innerWidth / innerHeight > 1.2;
  document.body.classList.toggle('wide', wide);
  const navW = wide ? $('sidenav').getBoundingClientRect().width : 0;
  const plates2d = wide && screen === 'game' && !host.is3d;
  const top = screen === 'learn' ? $('learnTop') : screen === 'game' && !plates2d ? $('topBar') : null;
  const bottom = screen === 'learn' ? $('learnPanel') : screen === 'game' && !plates2d ? $('bottomBar') : null;
  let tH = top ? top.getBoundingClientRect().bottom : 0;
  let bH = bottom && !(wide && screen === 'learn') ? innerHeight - bottom.getBoundingClientRect().top : 0;
  if (screen === 'game' && !wide) bH += 34; // the move strip sits above the bar
  if (plates2d) { tH = 52; bH = 52; }
  let sideW = wide && (screen === 'learn' || screen === 'game') ? Math.min(420, innerWidth * 0.3) : 0;
  if (screen === 'home') {
    // The board rests beside the play panel on wide screens, and above it on phones.
    const card = document.querySelector('.home-card')!.getBoundingClientRect();
    if (wide) { sideW = innerWidth >= 1200 ? Math.max(360, Math.min(540, (innerWidth - navW) * 0.40)) : card.right + 8; tH = 54; bH = 0; } else { tH = 12; bH = innerHeight - card.top + 6; }
  }
  const evalW = screen === 'learn' && !$('evalBar').hidden ? 22 : 0;
  const pad = wide ? 18 : 6;
  const availW = innerWidth - sideW - navW - pad * 2 - evalW;
  const availH = innerHeight - tH - bH - pad * 2;
  const cap = screen === 'home' ? (wide ? (innerWidth >= 1200 ? Math.min(520, innerWidth * 0.38, innerHeight - 140) : 720) : innerHeight * 0.44) : Infinity;
  const fitH = screen === 'home' && !wide ? Infinity : availH;
  const size = Math.max(160, Math.floor(Math.min(availW, fitH, cap) / 8) * 8);
  const wrap = $('board2d');
  wrap.style.width = `${size}px`; wrap.style.height = `${size}px`;
  const left = Math.round(screen === 'home' && wide && innerWidth >= 1200 ? innerWidth - navW - size - 24 : wide ? sideW + pad + evalW + (availW - size) / 2 : (innerWidth - size) / 2 + evalW / 2);
  const topPx = screen === 'home' ? (wide && innerWidth >= 1200 ? 86 : wide ? 76 : 12) : Math.round(tH + pad + (availH - size) / 2);
  wrap.style.left = `${left}px`;
  wrap.style.top = `${topPx}px`;
  const ev = $('evalBar');
  ev.style.left = `${Math.round(left - evalW)}px`; ev.style.top = wrap.style.top; ev.style.height = `${size}px`;
  const root = document.documentElement.style;
  root.setProperty('--side-w', `${sideW}px`);
  root.setProperty('--bx', `${left}px`); root.setProperty('--by', `${topPx}px`); root.setProperty('--bs', `${size}px`);
}
let layoutRaf = 0;
function layoutSoon() { cancelAnimationFrame(layoutRaf); layoutRaf = requestAnimationFrame(() => { layout(); layoutRaf = requestAnimationFrame(layout); }); }

// ---------------------------------------------------------------- sheets

const SHEETS = ['setupSheet', 'gallerySheet', 'settingsSheet', 'moreSheet', 'movesSheet', 'promoSheet', 'confirmSheet', 'resultSheet',
  'learnSheet', 'openingsSheet', 'openingDetailSheet', 'puzzleSheet', 'importSheet', 'onlineSheet', 'chatSheet', 'navSheet', 'accountSheet', 'botSheet', 'tournamentsSheet'];
function openSheet(id: string) {
  closeFlyouts();
  for (const s of SHEETS) $(s).hidden = s !== id;
  $('scrim').hidden = false;
  if (id === 'onlineSheet') renderOnline();
}
function closeSheets() {
  for (const s of SHEETS) $(s).hidden = true;
  $('scrim').hidden = true;
  if (pendingPromo) {
    pendingPromo = null;
    void host.setPosition(piecesMap());
  }
}

let confirmCb: (() => void) | null = null;
let confirmNoCb: (() => void) | null = null;
function confirm(title: string, text: string, yes: string, no: string, cb: () => void, onNo?: () => void) {
  $('confirmTitle').textContent = title; $('confirmText').textContent = text;
  $('confirmYes').textContent = yes; $('confirmNo').textContent = no;
  confirmCb = cb; confirmNoCb = onNo ?? null;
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

function buildSetup(mode?: 'ai' | 'local') {
  const draft = { ...prefs.setup };
  if (mode) draft.mode = mode;
  const refreshFields = () => {
    $('colorField').hidden = draft.mode === 'local';
    $('levelField').hidden = draft.mode === 'local';
    $('nameMe').hidden = draft.mode === 'local';
    $('nameW').hidden = draft.mode !== 'local';
    $('nameB').hidden = draft.mode !== 'local';
  };
  for (const k of ['me', 'w', 'b'] as const) {
    const id = k === 'me' ? 'nameMe' : k === 'w' ? 'nameW' : 'nameB';
    const input = $<HTMLInputElement>(id);
    input.value = names[k];
    input.onchange = () => { names[k] = input.value.trim() || names[k]; input.value = names[k]; store.set(id, names[k]); if (k === 'me') { try { localStorage.setItem(ACTIVE_PERSON_KEY, playerKey(names.me)); } catch { /* storage may be blocked */ } } };
  }
  seg('segMode', draft.mode === 'online' ? 'ai' : draft.mode, (v) => { draft.mode = v as 'ai' | 'local'; refreshFields(); });
  seg('segColor', draft.colorChoice, (v) => { draft.colorChoice = v as 'w' | 'b' | 'r'; });
  seg('segBoardMode2', prefs.boardMode, (v) => { void setBoardMode(v as BoardMode); });
  const levels = $('levels');
  levels.replaceChildren(...LEVELS.map((l) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<span></span><small></small>`;
    b.querySelector('span')!.textContent = levelName(l, getLanguage());
    b.querySelector('small')!.textContent = l.id === 8 ? t('level.full') : `≈ ${l.approxElo}`;
    b.classList.toggle('on', l.id === draft.level);
    b.onclick = () => { sound.ui(); draft.level = l.id; for (const x of levels.children) x.classList.toggle('on', x === b); };
    return b;
  }));
  const times = $('times');
  const cat: Record<string, string> = { untimed: t('tc.untimed'), bullet: t('tc.bullet'), blitz: t('tc.blitz'), rapid: t('tc.rapid'), classical: t('tc.classical') };
  times.replaceChildren(...TIME_CONTROLS.map((tc) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<span dir="ltr"></span><small></small>`;
    b.querySelector('span')!.textContent = tc.id === 'none' ? '∞' : tc.name;
    b.querySelector('small')!.textContent = cat[tc.category]!;
    b.classList.toggle('on', tc.id === (draft.tc ?? 'none'));
    b.onclick = () => { sound.ui(); draft.tc = tc.id; for (const x of times.children) x.classList.toggle('on', x === b); };
    return b;
  }));
  const manual = $<HTMLInputElement>('manualClock');
  manual.checked = !!draft.manualClock;
  manual.onchange = () => { draft.manualClock = manual.checked; };
  const hints = $<HTMLInputElement>('hintsSetup');
  hints.checked = prefs.hints;
  hints.onchange = () => { prefs.hints = hints.checked; host.showHints = hints.checked; store.set('hints2', prefs.hints); $<HTMLInputElement>('hints').checked = hints.checked; };
  refreshFields();
  $('startBtn').onclick = () => {
    const hc: Color = draft.colorChoice === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : draft.colorChoice;
    prefs.setup = { ...draft };
    store.set('setup2', prefs.setup);
    startGame({ mode: draft.mode === 'online' ? 'ai' : draft.mode, humanColor: hc, level: draft.level, tc: draft.tc ?? 'none', manualClock: !!draft.manualClock && timeControlById(draft.tc).initialMs > 0 });
  };
}

let galleryTab: 'venue' | 'board' | 'finish' = 'venue';
async function openGallery() {
  if (!host.v3) {
    if (!(await setBoardMode('3d').then(() => host.is3d))) return;
  } else if (!host.is3d) await setBoardMode('3d');
  const R = await import('@arab-chess/render');
  seg('galleryTabs', galleryTab, (v) => { galleryTab = v as typeof galleryTab; renderCards(R); });
  renderCards(R);
  openSheet('gallerySheet');
}
function renderCards(R: typeof import('@arab-chess/render')) {
  const v3 = host.v3!;
  const cards = $('cards');
  const items = galleryTab === 'venue' ? VENUES.map((v) => ({ id: v.id, name: v.name, desc: v.description, sw: v.swatch as string[] }))
    : galleryTab === 'board' ? R.BOARDS.map((b) => ({ id: b.id, name: b.name, desc: b.description, sw: b.swatch as string[] }))
    : R.FINISHES.map((f) => ({ id: f.id, name: f.name, desc: f.description, sw: f.swatch as string[] }));
  const current = galleryTab === 'venue' ? v3.venueId : galleryTab === 'board' ? v3.boardId : v3.finishId;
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
      if (galleryTab === 'venue') { v3.setVenue(it.id as VenueId); prefs.venue = it.id as VenueId; store.set('venue', prefs.venue); applyVenueSound(); }
      else if (galleryTab === 'board') { v3.setBoard(it.id); prefs.board = it.id; store.set('board', it.id); }
      else { v3.setFinish(it.id); prefs.finish = it.id; store.set('finish', it.id); }
      if (session) host.notePosition(piecesMap());
      updateHome();
      renderCards(R);
    };
    return b;
  }));
}

function applyVenueSound() {
  const v = venueById(host.v3?.venueId ?? prefs.venue);
  sound.setVenue(v.reverb, v.ambience);
}

// ---------------------------------------------------------------- learning hub

let analysis: Activity | null = null;
const learnCtx: LearnCtx = {
  host, sound, panel, lichess, toast, haptic,
  engine: () => ensureEngine(),
  enter(a, side) {
    stopEngine();
    if (session && !session.over && !isOnline()) { session.clock.pause(); saveGame(); }
    if (activity && activity !== a) activity.leave();
    activity = a;
    closeSheets();
    screen = 'learn';
    document.body.classList.remove('on-home', 'in-game');
    document.body.classList.add('in-learn');
    clearPremove(false);
    host.showHints = true;
    host.setShowcase(false);
    host.setOrientation(side, 'three-quarter');
    panel.setEval(null);
    panel.setExtra(null);
    layoutSoon();
  },
  exit() { goHome(); },
  startGame: (setup, moves) => startGame(setup, moves),
  openAnalysis: (o) => openAnalysis(o),
  openSheet, closeSheets,
  store,
  isMobile: isMobile(),
};

function leaveActivity() {
  if (!activity) return;
  activity.leave();
  activity = null;
  host.showHints = prefs.hints;
  panel.setEval(null);
}

function openAnalysis(o: { startFen: string; moves: string[]; names?: { w: string; b: string }; orientation?: Color; focusPly?: number }) {
  closeSheets();
  void import('./learn/analysis').then(({ Analysis }) => {
    const a = new Analysis(learnCtx);
    analysis = a;
    return a.start(o);
  }).catch(() => toast(t('loading'), 2000));
}

// Lazy singletons: the learning hub downloads only when the player opens it.
type OpeningsHubT = InstanceType<typeof import('./learn/openings').OpeningsHub>;
type PuzzleTrainerT = InstanceType<typeof import('./learn/puzzles').PuzzleTrainer>;
let openingsP: Promise<OpeningsHubT> | null = null;
let puzzlesP: Promise<PuzzleTrainerT> | null = null;
const loadOpenings = () => (openingsP ??= import('./learn/openings').then(({ OpeningsHub }) => new OpeningsHub(learnCtx)));
const loadPuzzles = () => (puzzlesP ??= import('./learn/puzzles').then(({ PuzzleTrainer }) => new PuzzleTrainer(learnCtx)));
const openings = { openList: () => { void loadOpenings().then((o) => o.openList()); } };
const puzzles = {
  start: (c: PuzzleCat) => loadPuzzles().then((pz) => pz.start(c)),
  daily: () => loadPuzzles().then((pz) => pz.daily()),
  startDrill: (due: Parameters<PuzzleTrainerT['startDrill']>[0], cb: Parameters<PuzzleTrainerT['startDrill']>[1]) =>
    loadPuzzles().then((pz) => pz.startDrill(due, cb)),
};

function openPuzzleMenu() {
  const list = $('puzzleCats');
  list.replaceChildren(...PUZZLE_CATS.map((c) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cat';
    b.textContent = t(`pz.cat.${c}` as never);
    b.onclick = () => { sound.ui(); closeSheets(); void puzzles.start(c as PuzzleCat); };
    return b;
  }));
  $('puzzleRating').textContent = t('pz.rating', { r: store.get<{ rating: number }>('puzzles', { rating: 1200 }).rating });
  $('dailyBtn').onclick = () => { closeSheets(); void puzzles.daily(); };
  openSheet('puzzleSheet');
}

function openImport() {
  const ta = $<HTMLTextAreaElement>('importText');
  const parse = (): { startFen: string; moves: string[]; names?: { w: string; b: string } } | null => {
    const txt = ta.value.trim();
    if (!txt) return null;
    if (!fenError(txt)) return { startFen: txt, moves: [] };
    try {
      const p = parsePgn(txt);
      return { startFen: p.startFen, moves: p.moves, names: { w: p.headers.White ?? t('white'), b: p.headers.Black ?? t('black') } };
    } catch { return null; }
  };
  $('importAnalyze').onclick = () => {
    const p = parse(); if (!p) { toast(t('game.importBad'), 3000); return; }
    openAnalysis({ ...p, focusPly: p.moves.length });
  };
  $('importPlay').onclick = () => {
    const p = parse(); if (!p) { toast(t('game.importBad'), 3000); return; }
    const turnAfter = (p.moves.length % 2 === 0) === (p.startFen.split(' ')[1] === 'w') ? 'w' : 'b';
    startGame({ mode: 'ai', humanColor: turnAfter, level: 4, tc: 'none', manualClock: false, ...(p.startFen !== START_FEN ? { fen: p.startFen } : {}) }, p.moves);
  };
  $('importPaste').onclick = async () => { try { ta.value = await navigator.clipboard.readText(); } catch { ta.focus(); } };
  openSheet('importSheet');
}

// ---------------------------------------------------------------- online (Lichess)

const ONLINE_TC: { label: string; minutes?: number; increment?: number; days?: number }[] = [
  { label: '10+0', minutes: 10, increment: 0 }, { label: '10+5', minutes: 10, increment: 5 }, { label: '15+10', minutes: 15, increment: 10 },
  { label: '30+0', minutes: 30, increment: 0 }, { label: '30+20', minutes: 30, increment: 20 },
  { label: '1', days: 1 }, { label: '3', days: 3 }, { label: '7', days: 7 },
];
let onlineTc = store.get('onlineTc', 1);
let onlineRated = store.get('onlineRated', false);
let seeking: AbortController | null = null;
let eventsStatus: 'connected' | 'reconnecting' | 'stopped' | 'auth' | 'off' = 'off';

function onlineErr(e: unknown) {
  if (e instanceof LichessError) {
    if (e.kind === 'auth') { toast(t('on.expired'), 4200); renderOnline(); return; }
    if (e.kind === 'rate') { toast(t('on.rate'), 4200); return; }
    if (e.kind === 'network') { toast(t('on.network'), 4200); return; }
    toast(t('on.error', { msg: e.message }), 4200); return;
  }
  if ((e as Error)?.name === 'AbortError') return;
  toast(t('on.network'), 4200);
}

function renderOnline() {
  renderArab();
  const box = $('onlineBody');
  const logged = lichess.loggedIn;
  $('onlineLogin').hidden = logged;
  $('onlineLogged').hidden = !logged;
  if (!logged) return;
  $('onlineHello').textContent = t('on.hello', { name: lichess.user?.username ?? '…' });
  const r = lichess.user?.perfs;
  $('onlineRatings').textContent = r ? ['rapid', 'classical', 'correspondence'].filter((k) => r[k]).map((k) => `${({ rapid: t('tc.rapid'), classical: t('tc.classical'), correspondence: t('tc.correspondence') } as Record<string, string>)[k]} ${r[k]!.rating}`).join(' · ') : '';
  $('onlineConn').textContent = eventsStatus === 'reconnecting' ? t('on.reconnecting') : eventsStatus === 'connected' ? t('on.connected') : '';
  const tcs = $('onlineTimes');
  tcs.replaceChildren(...ONLINE_TC.map((tc, i) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<span dir="ltr"></span><small></small>`;
    b.querySelector('span')!.textContent = tc.days ? `${tc.days}d` : tc.label;
    b.querySelector('small')!.textContent = tc.days ? t('on.days', { n: tc.days }) : (tc.minutes! + 40 * tc.increment! / 60)  >= 25 ? t('tc.classical') : t('tc.rapid');
    b.classList.toggle('on', i === onlineTc);
    b.onclick = () => { onlineTc = i; store.set('onlineTc', i); renderOnline(); };
    return b;
  }));
  const rated = $<HTMLInputElement>('onlineRated');
  rated.checked = onlineRated; rated.onchange = () => { onlineRated = rated.checked; store.set('onlineRated', onlineRated); };
  $('seekBtn').hidden = !!seeking; $('seekCancel').hidden = !seeking; $('seekStatus').hidden = !seeking;
  void box;
  void lichess.ongoing().then((games) => {
    const list = $('ongoing');
    list.replaceChildren(...games.map((g) => {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = `${g.opponent?.username ?? '?'} · ${g.speed ?? ''}`;
      b.onclick = () => { closeSheets(); void startOnline(g.gameId); };
      return b;
    }));
    $('ongoingWrap').hidden = games.length === 0;
  }).catch(() => { $('ongoingWrap').hidden = true; });
}

async function seek() {
  const tc = ONLINE_TC[onlineTc]!;
  seeking = new AbortController();
  renderOnline();
  try {
    await lichess.seek({ minutes: tc.minutes, increment: tc.increment, days: tc.days, rated: onlineRated, color: 'random' }, seeking.signal);
    if (tc.days) toast(t('on.seeking'), 3000);
  } catch (e) { onlineErr(e); }
  seeking = null;
  if (!$('onlineSheet').hidden) renderOnline();
}

async function challenge() {
  const name = $<HTMLInputElement>('challengeUser').value.trim();
  if (!name) return;
  const tc = ONLINE_TC[onlineTc]!;
  try { await lichess.challenge(name, { minutes: tc.minutes, increment: tc.increment, days: tc.days, rated: onlineRated, color: 'random' }); toast(t('on.challengeSent'), 3500); }
  catch (e) { onlineErr(e); }
}

function startEvents() {
  if (!lichess.loggedIn) return;
  lichess.startEvents(onAccountEvent, (s) => { eventsStatus = s; if (s === 'auth') { toast(t('on.expired'), 4200); } if (!$('onlineSheet').hidden) renderOnline(); });
}

function onAccountEvent(e: AccountEvent) {
  if (e.type === 'gameStart' && e.game) {
    seeking?.abort(); seeking = null;
    if (online?.id === e.game.gameId) return;
    closeSheets();
    toast(t('on.gameStart', { name: e.game.opponent?.username ?? '' }), 2500);
    void startOnline(e.game.gameId);
  } else if (e.type === 'challenge' && e.challenge && e.challenge.destUser?.name?.toLowerCase() === lichess.user?.username.toLowerCase()) {
    const c = e.challenge;
    const tcText = c.timeControl?.show ?? (c.timeControl?.daysPerTurn ? t('on.days', { n: c.timeControl.daysPerTurn }) : '');
    confirm(t('on.challengeIn', { name: c.challenger?.name ?? '?', tc: tcText }), c.rated ? t('on.rated') : '', t('on.accept'), t('on.decline'),
      () => { lichess.acceptChallenge(c.id).catch(onlineErr); }, () => { lichess.declineChallenge(c.id).catch(onlineErr); });
  }
}

function stopOnline() {
  online?.abort.abort();
  online = null;
}

async function startOnline(gameId: string) {
  stopOnline();
  const abort = new AbortController();
  const me = lichess.user?.id;
  let started = false;
  const handle = (ev: GameFull | GameState | { type: string; [k: string]: unknown }) => {
    if (ev.type === 'gameFull') {
      const g = ev as GameFull;
      const color: Color = g.white.id === me ? 'w' : 'b';
      const nm = (p: GameFull['white']) => p.aiLevel ? `Lichess AI ${p.aiLevel}` : `${p.title ? `${p.title} ` : ''}${p.name ?? '?'}${p.rating ? ` (${p.rating})` : ''}`;
      const inf = (p: GameFull['white']): PlayerInfo => p.aiLevel ? { name: `Lichess AI ${p.aiLevel}` } : { name: p.name ?? '?', title: p.title ?? undefined, rating: p.rating ?? undefined };
      online = { via: 'lichess', id: g.id, color, abort, names: { w: nm(g.white), b: nm(g.black) }, info: { w: inf(g.white), b: inf(g.black) }, serverMoves: [], status: g.state.status, drawAsked: false, chat: [] };
      setChatUnread(0);
      const tc = g.clock ? `${g.clock.initial / 60000}+${g.clock.increment / 1000}` : 'none';
      const fen = g.initialFen && g.initialFen !== 'startpos' ? g.initialFen : undefined;
      const moves = g.state.moves ? g.state.moves.split(' ') : [];
      startGame({ mode: 'online', humanColor: color, level: 0, tc, manualClock: false, onlineId: g.id, ...(fen ? { fen } : {}) }, moves);
      online!.serverMoves = moves;
      started = true;
      applyState(g.state);
    } else if (ev.type === 'gameState' && started) applyState(ev as GameState);
    else if (ev.type === 'chatLine' && online) {
      const c = ev as unknown as { username: string; text: string; room: string };
      online.chat.push({ u: c.username, text: c.text });
      const n = onIncoming(prefs.chat, { unread: chatUnread }, { from: c.username, text: c.text }, lichess.user?.username ?? null, !$('chatSheet').hidden);
      setChatUnread(n.unread);
      if (n.popup) toast(n.popup, POPUP_MS);
      renderChat();
    } else if (ev.type === 'opponentGone' && online) {
      const o = ev as unknown as { gone: boolean; claimWinInSeconds?: number };
      online.gone = o.gone ? o.claimWinInSeconds ?? 0 : undefined;
      updateStatus();
      if (o.gone && o.claimWinInSeconds === 0) confirm(t('on.claim'), t('on.opponentGone', { s: 0 }), t('on.claim'), t('close'), () => { lichess.claimVictory(online!.id).catch(onlineErr); });
    }
  };
  try {
    await lichess.streamGame(gameId, handle as never, abort.signal, (s) => { if (s === 'reconnecting' && online) setStatus(t('on.reconnecting'), true); });
  } catch (e) { onlineErr(e); }
}

function applyState(st: GameState) {
  const s = session; const o = online;
  if (!s || !o) return;
  const moves = st.moves ? st.moves.split(' ') : [];
  o.serverMoves = moves;
  o.status = st.status;
  const local = s.game.historyUci();
  const same = local.length <= moves.length && local.every((m, i) => m === moves[i]);
  if (!same) { void rebuildOnline(); }
  else if (moves.length > local.length) {
    // New moves from the server (normally the opponent's reply).
    for (const m of moves.slice(local.length)) {
      const r = s.playUci(m);
      if (r) void showMove(r, false);
    }
  }
  const turn: Color = moves.length % 2 === 0 ? (s.game.startFen.split(' ')[1] as Color) : (s.game.startFen.split(' ')[1] === 'w' ? 'b' : 'w');
  if (s.clock.timed) s.clock.set({ w: st.wtime, b: st.btime, running: st.status === 'started' && moves.length >= 2 ? turn : null });
  const oppDraw = o.color === 'w' ? st.bdraw : st.wdraw;
  if (oppDraw && !o.drawAsked && st.status === 'started') {
    o.drawAsked = true;
    confirm(t('on.drawOffer'), '', t('on.accept'), t('on.decline'), () => { lichess.draw(o.id, true).catch(onlineErr); }, () => { lichess.draw(o.id, false).catch(onlineErr); });
  }
  if (!oppDraw) o.drawAsked = false;
  if (st.status !== 'started' && st.status !== 'created' && !s.over) {
    const winner: Color | null = st.winner === 'white' ? 'w' : st.winner === 'black' ? 'b' : null;
    const reason = ({ mate: 'checkmate', resign: 'resign', outoftime: 'timeout', timeout: 'resign', draw: 'agreement', stalemate: 'stalemate', aborted: 'agreement' } as Record<string, GameResult['reason']>)[st.status] ?? (winner ? 'resign' : 'agreement');
    s.finish({ score: winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2', winner, reason });
    if (st.status === 'aborted') { toast(t('on.aborted'), 2500); refresh(); return; }
    void endGame(s.result!);
  }
  refresh();
}

async function rebuildOnline() {
  const o = online; const s = session;
  if (!o || !s) return;
  const fresh = new GameSession({ ...s.setup });
  for (const m of o.serverMoves) if (!fresh.playUci(m)) break;
  session = fresh;
  clearPremove(false);
  await resyncGame();
}

async function sendOnlineMove(uci: string) {
  const o = online; if (!o) return;
  if (o.via === 'arab') { arab?.move(o.id, uci, (session?.moves.length ?? 1) - 1); return; }
  try { await lichess.move(o.id, uci); }
  catch (e) { toast(t('on.moveFail'), 2500); onlineErr(e); await rebuildOnline(); }
}

// ---------------------------------------------------------------- online (our own game server)

/**
 * Our server's address. A ?server= link (or a value remembered from one) is accepted only
 * for our own Fly/Cloud Run addresses (online/game-server.ts), so a crafted link cannot
 * point the token-bearing hello at someone else's server; a remembered non-matching value
 * is deleted. The build's VITE_GAME_SERVER is trusted as-is. Empty = not offered.
 */
const GAME_SERVER = (() => {
  const choice = resolveGameServer(
    new URLSearchParams(location.search).get('server'),
    store.get<unknown>('gameServer', ''),
    import.meta.env.VITE_GAME_SERVER as string | undefined,
  );
  if (choice.persist !== undefined) {
    if (choice.persist) store.set('gameServer', choice.persist); else store.del('gameServer');
  }
  return choice.server;
})();
let arab: ArabServerClient | null = null;
let account: AccountApi | null = null;
let arabTc = store.get('arabTc', '5+0');
let arabSeeking = false;
const CONN_AR: Record<ServerConn, string> = { off: '', connecting: t('on.connecting'), online: t('on.connectedDot'), reconnecting: t('on.reconnectingShort') };

function arabClient(): ArabServerClient | null {
  if (!GAME_SERVER) return null;
  if (!arab) {
    arab = new ArabServerClient(GAME_SERVER, () => account?.auth?.accessToken() ?? Promise.resolve(null));
    arab.onMessage = onArabMessage;
    arab.onConn = (c) => {
      if (c === 'reconnecting' && online?.via === 'arab' && session && !session.over) setStatus(t('on.reconnecting'), true);
      renderArab();
    };
  }
  arab.connect(names.me);
  return arab;
}

function renderArab() {
  const box = $('arabOnline');
  box.hidden = !GAME_SERVER;
  if (!GAME_SERVER) return;
  const c = arab?.conn ?? 'off';
  $('arabConn').textContent = CONN_AR[c];
  const r = arab?.me?.ratings ?? {};
  const CAT_AR: Record<string, string> = { bullet: t('tc.bullet'), blitz: t('tc.blitz'), rapid: t('tc.rapid'), classical: t('tc.classical') };
  $('arabRatings').textContent = arab?.me ? [`${arab.me.name}`, ...Object.entries(r).map(([k, v]) => `${CAT_AR[k]} ${v!.rating}${v!.provisional ? '?' : ''}`)].join(' · ') : '';
  const times = $('arabTimes');
  if (!times.childElementCount) times.replaceChildren(...QUICK_TCS.map((id) => {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.v = id; b.dir = 'ltr'; b.textContent = id;
    b.onclick = () => { sound.ui(); arabTc = id; store.set('arabTc', id); renderArab(); };
    return b;
  }));
  for (const b of times.querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', b.dataset.v === arabTc);
  $('arabSeek').hidden = arabSeeking; $('arabCancel').hidden = !arabSeeking;
  $('arabStatus').hidden = !arabSeeking;
  if (arabSeeking) $('arabStatus').textContent = t('on.seekTc', { tc: arabTc });
}

function bindArab() {
  $('arabSeek').onclick = () => {
    sound.ui();
    const c = arabClient(); if (!c) return;
    arabSeeking = true; $('arabInviteBox').hidden = true;
    c.seek(tcFromId(arabTc), $<HTMLInputElement>('arabRated').checked);
    renderArab();
  };
  $('arabCancel').onclick = () => { sound.ui(); arab?.cancelSeek(); arabSeeking = false; renderArab(); };
  $('arabInvite').onclick = () => { sound.ui(); const c = arabClient(); if (!c) return; arabSeeking = false; c.invite(tcFromId(arabTc), 'random'); renderArab(); };
  $('arabCopy').onclick = () => void copyText($<HTMLInputElement>('arabInviteLink').value, t('on.inviteCopied'));
}

const REASON: Partial<Record<string, GameResult['reason']>> = { aborted: 'agreement' };

function onArabMessage(m: ServerMessage) {
  switch (m.t) {
    case 'welcome': renderArab(); return;
    case 'seeking': arabSeeking = true; renderArab(); return;
    case 'invite': {
      const link = new URL(location.href); link.search = `?join=${m.gameId}`; link.hash = '';
      $<HTMLInputElement>('arabInviteLink').value = link.href;
      $('arabInviteBox').hidden = false;
      $('arabStatus').hidden = false; $('arabStatus').textContent = t('on.inviteSend');
      return;
    }
    case 'game-state': {
      if (m.status === 'waiting') return;
      arabSeeking = false; renderArab();
      const s = session;
      if (!online || online.via !== 'arab' || online.id !== m.gameId || !s) {
        if (m.status === 'over' && m.you == null) return;
        stopOnline();
        const color: Color = m.you ?? 'w';
        const label = (p: typeof m.white) => p ? `${p.name} (${p.rating}${p.provisional ? '?' : ''})` : '…';
        const info = (p: typeof m.white): PlayerInfo => ({ name: p?.name ?? '…', rating: p?.rating });
        online = { via: 'arab', id: m.gameId, color, abort: new AbortController(), names: { w: label(m.white), b: label(m.black) }, info: { w: info(m.white), b: info(m.black) }, serverMoves: [...m.moves], status: m.status, drawAsked: false, chat: [] };
        setChatUnread(0);
        closeSheets();
        startGame({ mode: 'online', humanColor: color, level: 0, tc: tcId(m.tc), manualClock: false, onlineId: m.gameId }, m.moves);
      } else {
        online.serverMoves = [...m.moves];
        const local = s.game.historyUci();
        if (local.length !== m.moves.length || local.some((x, i) => x !== m.moves[i])) void rebuildOnline();
      }
      arabClocks(m.clocks);
      if (m.drawOfferBy && m.drawOfferBy !== online!.color) arabDrawOffer();
      if (m.over) arabOver(m.over);
      refresh();
      return;
    }
    case 'move-ok': {
      const o = online, s = session;
      if (!o || o.via !== 'arab' || o.id !== m.gameId || !s) return;
      o.serverMoves = [...o.serverMoves.slice(0, m.ply), m.uci];
      const local = s.game.historyUci();
      if (local.length === m.ply) { const r = s.playUci(m.uci); if (r) void showMove(r, false); }
      else if (local[m.ply] !== m.uci) void rebuildOnline();
      arabClocks(m.clocks);
      refresh();
      return;
    }
    case 'move-rejected':
      if (online?.via === 'arab' && online.id === m.gameId) { toast(t('on.moveFail'), 2500); void rebuildOnline(); }
      return;
    case 'draw-offered': if (online?.via === 'arab' && m.by !== online.color) arabDrawOffer(); return;
    case 'draw-declined': toast(t('on.drawDeclined'), 2200); return;
    case 'game-over': if (online?.via === 'arab' && online.id === m.gameId) { arabOver(m); refresh(); } return;
    case 'error': if (m.code !== 'no-game') toast(t('on.error', { msg: m.message }), 3500); else toast(t('on.gameNotFound'), 3500); return;
    default: return;
  }
}

function arabClocks(c: { whiteMs: number; blackMs: number; running: Color | null }) {
  if (session?.clock.timed) session.clock.set({ w: c.whiteMs, b: c.blackMs, running: c.running });
}
function arabDrawOffer() {
  const o = online; if (!o || o.drawAsked) return;
  o.drawAsked = true;
  confirm(t('on.drawOffer'), '', t('on.accept'), t('on.decline'), () => { o.drawAsked = false; arab?.answerDraw(o.id, true); }, () => { o.drawAsked = false; arab?.answerDraw(o.id, false); });
}
function arabOver(over: { result: string; reason: string; ratings?: { w: { before: number; after: number }; b: { before: number; after: number } } }) {
  const s = session; const o = online;
  if (!s || !o || s.over) return;
  if (over.reason === 'aborted') { s.finish({ score: '1/2-1/2', winner: null, reason: 'agreement' }); toast(t('on.aborted'), 2500); refresh(); return; }
  const winner: Color | null = over.result === '1-0' ? 'w' : over.result === '0-1' ? 'b' : null;
  s.finish({ score: over.result as GameResult['score'], winner, reason: REASON[over.reason] ?? (over.reason as GameResult['reason']) });
  if (over.ratings) {
    const r = over.ratings[o.color];
    const d = r.after - r.before;
    toast(t('on.yourRating', { r: r.after, d: `${d >= 0 ? '+' : ''}${d}` }), 4500);
  }
  void endGame(s.result!);
}

let chatUnread = 0;
function setChatUnread(n: number) {
  chatUnread = n;
  const b = $('chatBadge');
  b.textContent = badgeText(n); b.hidden = !n;
  $('chatBtn').setAttribute('aria-label', n ? t('on.chatNew', { n }) : t('game.chat'));
}

function renderChat() {
  const log = $('chatLog');
  const on = prefs.chat.enabled;
  $('chatOff').hidden = on; log.hidden = !on;
  $<HTMLInputElement>('chatInput').disabled = !on; $<HTMLButtonElement>('chatSend').disabled = !on;
  $<HTMLInputElement>('chatEnabled2').checked = on;
  if (!on) { log.replaceChildren(); return; }
  log.replaceChildren(...(online?.chat ?? []).slice(-40).map((c) => { const p = document.createElement('p'); const b = document.createElement('b'); b.textContent = `${c.u}: `; p.append(b, c.text); return p; }));
  log.scrollTop = log.scrollHeight;
}

function saveChatPrefs(p: Partial<ChatPrefs>) {
  prefs.chat = { ...prefs.chat, ...p };
  store.set('chat', prefs.chat);
  if (!prefs.chat.enabled || !prefs.chat.badge) setChatUnread(0);
  $<HTMLInputElement>('chatEnabled').checked = prefs.chat.enabled;
  $<HTMLInputElement>('chatBadgeToggle').checked = prefs.chat.badge;
  $<HTMLInputElement>('chatPopup').checked = prefs.chat.popup;
  $<HTMLInputElement>('chatBadgeToggle').disabled = $<HTMLInputElement>('chatPopup').disabled = !prefs.chat.enabled;
  renderChat();
}

// ---------------------------------------------------------------- settings & PWA

let installEvent: (Event & { prompt(): Promise<void> }) | null = null;
let lastAutoChange = 0;

function bindSettings() {
  const language = $<HTMLSelectElement>('language');
  language.value = getLanguage();
  language.onchange = () => {
    store.set('language', language.value);
    setLanguage(language.value);
  };
  onLanguageChange(() => {
    applyStatic();
    buildSetup();
    buildThemePicker($('theme2d'), prefs.theme2d, (id) => { prefs.theme2d = id; store.set('theme2d', id); host.b2.setTheme(id); });
    updateHome();
    refresh();
    if (screen === 'learn' && activity) void activity.resync();
  });
  const quality = $<HTMLSelectElement>('quality');
  quality.value = prefs.quality;
  quality.onchange = () => {
    prefs.quality = quality.value as typeof prefs.quality; store.set('quality', prefs.quality);
    if (prefs.quality !== 'auto') host.v3?.setQuality(prefs.quality);
    lastAutoChange = performance.now();
  };
  const bindCheck = (id: string, key: 'sound' | 'ambience' | 'haptics' | 'hints' | 'autoFlip' | 'hud' | 'coords' | 'premove' | 'anim2d', storeKey: string, apply: (v: boolean) => void) => {
    const el = $<HTMLInputElement>(id);
    el.checked = prefs[key]; apply(prefs[key]);
    el.onchange = () => { prefs[key] = el.checked; store.set(storeKey, el.checked); apply(el.checked); };
  };
  bindCheck('sound', 'sound', 'sound', (v) => { sound.enabled = v; });
  bindCheck('ambience', 'ambience', 'ambience', (v) => sound.setAmbience(v));
  bindCheck('haptics', 'haptics', 'haptics', () => undefined);
  bindCheck('hints', 'hints', 'hints2', (v) => { if (screen !== 'learn') host.showHints = v; });
  bindCheck('autoFlip', 'autoFlip', 'autoFlip', () => undefined);
  bindCheck('hudToggle', 'hud', 'showHud', (v) => { $('hud').hidden = !v; });
  bindCheck('coords', 'coords', 'coords', (v) => host.b2.setCoordinates(v));
  bindCheck('premoveToggle', 'premove', 'premove', (v) => { if (!v) clearPremove(); });
  bindCheck('anim2d', 'anim2d', 'anim2d', (v) => { host.b2.animations = v; });
  $<HTMLInputElement>('chatEnabled').onchange = (e) => saveChatPrefs({ enabled: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('chatEnabled2').onchange = (e) => saveChatPrefs({ enabled: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('chatBadgeToggle').onchange = (e) => saveChatPrefs({ badge: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('chatPopup').onchange = (e) => saveChatPrefs({ popup: (e.target as HTMLInputElement).checked });
  saveChatPrefs({});
  const slider = (id: string, key: 'sfxLevel' | 'ambLevel', apply: (v: number) => void) => {
    const el = $<HTMLInputElement>(id);
    el.value = String(Math.round(prefs[key] * 100)); apply(prefs[key]);
    el.oninput = () => { prefs[key] = Number(el.value) / 100; store.set(key, prefs[key]); apply(prefs[key]); };
  };
  slider('sfxLevel', 'sfxLevel', (v) => sound.setSfxLevel(v));
  slider('ambLevel', 'ambLevel', (v) => sound.setAmbienceLevel(v));
  buildThemePicker($('theme2d'), prefs.theme2d, (id) => { prefs.theme2d = id; store.set('theme2d', id); host.b2.setTheme(id); });
  host.b2.setTheme(prefs.theme2d);
  seg('segBoardMode', prefs.boardMode, (v) => { void setBoardMode(v as BoardMode); });
  seg('segSkin', store.get<string>('skin', 'classic') === 'walnut' ? 'walnut' : 'classic', (v) => {
    store.set('skin', v);
    document.documentElement.classList.toggle('skin-classic', v === 'classic');
    document.documentElement.classList.toggle('skin-walnut', v === 'walnut');
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', v === 'classic' ? '#16120F' : '#16120F');
    layout();
  });

  $('fullscreenBtn').onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => toast(t('toast.fullscreenFail')));
  };
  $('credits').textContent = t('set.credits');
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator as unknown as { standalone?: boolean }).standalone;
  $('iosNote').hidden = !ios;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as typeof installEvent;
    for (const b of document.querySelectorAll<HTMLElement>('#installBtn, #installBtn2, [data-go=install]')) b.hidden = false;
  });
  const install = async () => {
    if (!installEvent) { if (ios) toast(t('toast.installIos'), 4000); return; }
    await installEvent.prompt();
    installEvent = null;
    for (const b of document.querySelectorAll<HTMLElement>('#installBtn, #installBtn2, [data-go=install]')) b.hidden = true;
  };
  $('installBtn').onclick = install; $('installBtn2').onclick = install;
}

async function copyText(text: string, ok: string) {
  try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast(t('toast.copyFail')); }
}
const copyPgn = () => session && copyText(session.pgn({ w: playerName('w'), b: playerName('b') }), t('toast.pgnCopied'));

function bindUi() {
  $('scrim').onclick = () => { if ($('resultSheet').hidden && $('promoSheet').hidden) closeSheets(); };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-close]')) b.onclick = () => { sound.ui(); closeSheets(); };
  $('newBtn').onclick = () => { sound.ui(); buildSetup(); openSheet('setupSheet'); };
  $('newBtn2').onclick = $('newBtn').onclick;
  $('resultNewBtn').onclick = $('newBtn').onclick;
  $('quickBtn').onclick = () => { sound.ui(); startGame({ mode: 'ai', humanColor: Math.random() < 0.5 ? 'w' : 'b', level: prefs.setup.level, tc: prefs.quickTc, manualClock: false }); };
  $('friendBtn').onclick = () => { sound.ui(); buildSetup('local'); openSheet('setupSheet'); };
  bindNav();
  $('resumeBtn').onclick = () => { sound.ui(); void resumeGame(); };
  $('rematchBtn').onclick = () => {
    if (!session) return;
    const s = session.setup;
    startGame({ ...s, humanColor: s.mode === 'ai' ? (s.humanColor === 'w' ? 'b' : 'w') : s.humanColor });
  };
  $('reviewBtn').onclick = () => { closeSheets(); host.setCameraView(VIEWS[viewIdx]![0]); };
  $('resultAnalyzeBtn').onclick = () => analyseCurrent();
  $('playerPageBtn').onclick = () => openPlayerPage();
  $('playersBtn').onclick = () => { sound.ui(); location.href = './player'; };
  $('analyzeBtn').onclick = () => analyseCurrent();
  $('galleryBtn').onclick = () => { sound.ui(); void openGallery(); };
  $('galleryBtn2').onclick = $('galleryBtn').onclick;
  $('gpuDetails').addEventListener('toggle', () => { if (($('gpuDetails') as HTMLDetailsElement).open) $('gpuDiag').textContent = gpuReport() + (host.error3d ? `\n3D: ${host.error3d}` : ''); });
  $('gpuCopy').onclick = () => { void copyText($('gpuDiag').textContent ?? '', t('toast.detailsCopied')); };
  $('homeSettingsBtn').onclick = () => { sound.ui(); openSheet('settingsSheet'); };
  $('settingsBtn2').onclick = $('homeSettingsBtn').onclick;
  $('menuBtn').onclick = () => { sound.ui(); goHome(); };
  $('learnBack').onclick = () => { sound.ui(); goHome(); };
  $('learnFlip').onclick = () => { if (activity && activity.id === 'analysis') (activity as Activity & { flip(): void }).flip(); else { host.setOrientation(host.b2.orientation === 'w' ? 'b' : 'w'); void activity?.resync(); } };
  $('moreBtn').onclick = () => { sound.ui(); openSheet('moreSheet'); };
  $('movesBtn').onclick = () => { sound.ui(); updateStrip(); openSheet('movesSheet'); };
  $('copyPgnBtn').onclick = () => { void copyPgn(); closeSheets(); };
  $('copyFenBtn').onclick = () => { if (session) void copyText(session.game.fen, t('game.fenCopied')); closeSheets(); };
  $('copyPgnBtn2').onclick = () => void copyPgn();
  $('resultPgnBtn').onclick = () => void copyPgn();
  $('flipBtn').onclick = () => { closeSheets(); flipTo(viewSide === 'w' ? 'b' : 'w'); };
  $('viewBtn').onclick = () => {
    sound.ui();
    viewIdx = (viewIdx + 1) % VIEWS.length;
    host.setCameraView(VIEWS[viewIdx]![0]);
    toast(t('view.toast', { name: t(VIEWS[viewIdx]![1]) }), 1200);
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('.mode-toggle')) b.onclick = () => { sound.ui(); void setBoardMode(host.mode === '3d' ? '2d' : '3d'); };
  $('undoBtn').onclick = () => void undo();
  $('clockBtn').onclick = () => pressHumanClock();
  $('resignBtn').onclick = () => {
    if (!session || session.over) return;
    if (isOnline()) {
      const o = online!;
      if (o.via === 'arab') {
        if (session.moves.length < 2) { arab?.resign(o.id); return; }
        confirm(t('confirm.resign'), t('confirm.resignLoss'), t('confirm.iResign'), t('confirm.keepPlaying'), () => { arab?.resign(o.id); });
        return;
      }
      if (session.moves.length < 2) { lichess.abort(o.id).catch(onlineErr); return; }
      confirm(t('confirm.resign'), t('confirm.resignLichess'), t('confirm.iResign'), t('confirm.keepPlaying'), () => { lichess.resign(o.id).catch(onlineErr); });
      return;
    }
    const who = session.setup.mode === 'local' ? session.game.turn : humanColor();
    confirm(t('confirm.resign'), session.setup.mode === 'local' ? t('confirm.resignSide', { side: sideName(who) }) : t('confirm.resignKing'), t('confirm.iResign'), t('confirm.keepPlaying'), () => {
      const r = session!.resign(who);
      if (r) { saveGame(); void endGame(r); }
    });
  };
  $('offerBtn').onclick = () => {
    if (!session || session.over) return;
    if (isOnline() && online?.via === 'arab') { arab?.offerDraw(online.id); toast(t('draw.sent'), 2000); return; }
    if (isOnline()) { lichess.draw(online!.id, true).then(() => toast(t('draw.sent'), 2000)).catch(onlineErr); return; }
    if (session.setup.mode === 'local') {
      const to = session.game.turn === 'w' ? 'b' : 'w';
      confirm(t('confirm.drawOffer'), t('confirm.drawAsk', { side: sideName(to) }), t('confirm.acceptDraw'), t('confirm.continue'), () => { const r = session!.agreeDraw(); if (r) void endGame(r); });
      return;
    }
    const cp = lastInfo ? (lastInfo.mate != null ? (lastInfo.mate > 0 ? 9999 : -9999) : lastInfo.scoreCp ?? 0) : 0;
    const fromAi = session.game.turn === aiColor() ? cp : -cp;
    const accept = session.moves.length >= 30 && (Math.abs(fromAi) < 35 || fromAi < -180);
    if (accept) { toast(t('draw.acceptedBot')); const r = session.agreeDraw(); if (r) void endGame(r); }
    else toast(session.moves.length < 30 ? t('draw.botPlays') : t('draw.botDeclined'), 2600);
  };
  $('confirmYes').onclick = () => { const cb = confirmCb; confirmCb = null; confirmNoCb = null; closeSheets(); cb?.(); };
  $('confirmNo').onclick = () => { const cb = confirmNoCb; confirmCb = null; confirmNoCb = null; closeSheets(); cb?.(); };
  for (const b of document.querySelectorAll<HTMLButtonElement>('#promoChoices button')) {
    b.onclick = () => {
      const p = pendingPromo; pendingPromo = null;
      closeSheets();
      if (p) void commitMove(p.from, p.to, b.dataset.p as PieceType, p.drag);
    };
  }
  $('promoCancel').onclick = () => closeSheets();

  // Learning hub & online
  $('openingsBtn').onclick = () => { sound.ui(); openings.openList(); };
  $('openingsBtn2').onclick = $('openingsBtn').onclick;
  $('puzzlesBtn').onclick = () => { sound.ui(); openPuzzleMenu(); };
  $('puzzlesBtn2').onclick = $('puzzlesBtn').onclick;
  $('analysisBtn').onclick = () => { sound.ui(); openImport(); };
  $('importBtn').onclick = () => { closeSheets(); openImport(); };
  $('onlineBtn').onclick = () => { sound.ui(); if (GAME_SERVER) arabClient(); openSheet('onlineSheet'); };
  bindArab();
  $('lichessLogin').onclick = () => { lichess.login().catch(onlineErr); };
  $('lichessLogout').onclick = async () => { await lichess.logout(); eventsStatus = 'off'; renderOnline(); };
  $('seekBtn').onclick = () => void seek();
  $('seekCancel').onclick = () => { seeking?.abort(); seeking = null; renderOnline(); };
  $('challengeBtn').onclick = () => void challenge();
  $('chatBtn').onclick = () => { setChatUnread(0); renderChat(); openSheet('chatSheet'); };
  $('chatSend').onclick = () => {
    const inp = $<HTMLInputElement>('chatInput');
    const text = inp.value.trim();
    if (!text || !online) return;
    inp.value = '';
    lichess.chat(online.id, text).catch(onlineErr);
  };

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
    if (e.key === 'Escape') { closeSheets(); return; }
    if (!$('scrim').hidden || screen !== 'game') return;
    if (e.code === 'Space') { e.preventDefault(); pressHumanClock(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); void undo(); }
    else if (e.key.toLowerCase() === 'f') flipTo(viewSide === 'w' ? 'b' : 'w');
    else if (e.key.toLowerCase() === 'v') $('viewBtn').click();
    else if (e.key.toLowerCase() === 'd') void setBoardMode(host.mode === '3d' ? '2d' : '3d');
  });

  const unlock = () => { sound.unlock(); applyVenueSound(); sound.setAmbience(prefs.ambience); sound.setSfxLevel(prefs.sfxLevel); sound.setAmbienceLevel(prefs.ambLevel); };
  addEventListener('pointerdown', unlock, { once: true });
  addEventListener('keydown', unlock, { once: true });

  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    sound.suspend(hidden);
    if (!session || session.over || isOnline()) return;
    if (hidden) { session.clock.pause(); saveGame(); }
    else if (screen === 'game') session.clock.resume();
  });
  addEventListener('pagehide', () => saveGame());
  addEventListener('resize', layoutSoon);

  let calmTimer = 0;
  const wakeChrome = () => { document.body.classList.remove('calm'); clearTimeout(calmTimer); calmTimer = window.setTimeout(() => document.body.classList.add('calm'), 8000); };
  addEventListener('pointerdown', wakeChrome); addEventListener('pointermove', wakeChrome, { passive: true });
  wakeChrome();
}

function updateHome() {
  const saved = session && !session.over && session.moves.length > 0 && !isOnline();
  for (const b of document.querySelectorAll<HTMLElement>('#resumeBtn, [data-go=resume]')) b.hidden = !saved;
  renderQuickTimes();
  if (saved) $('resumeBtn').textContent = t('home.resumeMoves', { moves: Math.ceil(session!.moves.length / 2) });
  const v = venueById(host.v3?.venueId ?? prefs.venue);
  $('venueNote').textContent = host.is3d ? `${v.name} · ${t('mode.3d')}` : `${t('mode.2d')} · ${t('home.free')}`;
}

// ---------------------------------------------------------------- loop (clock, zeitnot, HUD)

let autoLowSince = 0;

function gameTick() {
  const s = session;
  if (!s || screen !== 'game') return;
  if (!s.over && !isOnline()) {
    const flag = s.checkFlag();
    if (flag) { haptic([60, 40, 60]); void endGame(flag); return; }
  }
  if (online?.gone && online.gone > 0) { online.gone = Math.max(0, online.gone - 0.1); }
  updatePlates();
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
}

const fpsEl = $('fps'), msEl = $('ms'), grid = $('hudgrid');
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
let raf2d = { frames: 0, since: performance.now(), fps: 0, worst: 0, last: performance.now() };
function count2d() {
  if ($('hud').hidden || host.is3d) return;
  const now = performance.now();
  raf2d.frames++; raf2d.worst = Math.max(raf2d.worst, now - raf2d.last); raf2d.last = now;
  if (now - raf2d.since > 1000) { raf2d.fps = raf2d.frames * 1000 / (now - raf2d.since); raf2d.frames = 0; raf2d.since = now; }
  requestAnimationFrame(count2d);
}

function updateHud() {
  const hudOn = !$('hud').hidden;
  const v3 = host.is3d ? host.v3 : null;
  if (hudOn) {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const eng = engineState === 'error' ? `error: ${engineError}` : engineState === 'loading' ? 'loading 7 MB…'
      : engineState === 'thinking' ? `thinking d${lastInfo?.depth ?? 0}` : engine ? 'ready' : 'idle';
    let rows: [string, string][];
    if (v3) {
      const s = v3.stats();
      fpsEl.textContent = s.idle ? 'idle' : fmt(s.fps);
      fpsEl.className = s.idle ? 'good' : s.fps >= 55 ? 'good' : s.fps >= 40 ? 'warn' : 'bad';
      msEl.textContent = `${fmt(s.frameMs, 1)} ms (max ${fmt(s.worstMs, 0)})`;
      rows = [
        ['view', '3D'], ['backend', s.backend], ['quality', `${s.quality}${prefs.quality === 'auto' ? ' (auto)' : ''}${v3.lite ? ' · lite' : ''}`],
        ['render', `${s.renderWidth}×${s.renderHeight}`], ['draws', fmt(s.drawCalls)], ['tris (frame)', fmt(s.triangles)], ['tris (pieces)', fmt(s.pieceTris)],
        ['textures', fmt(s.textures)], ['JS heap', s.jsHeapMb != null ? `${fmt(s.jsHeapMb)} / ${fmt(s.jsHeapLimitMb ?? 0)} MB` : 'n/a'],
      ];
    } else {
      if (raf2d.frames === 0 && performance.now() - raf2d.last > 600) { raf2d = { frames: 0, since: performance.now(), fps: 0, worst: 0, last: performance.now() }; requestAnimationFrame(count2d); }
      fpsEl.textContent = fmt(raf2d.fps); fpsEl.className = raf2d.fps >= 55 ? 'good' : 'warn';
      msEl.textContent = `max ${fmt(raf2d.worst, 0)} ms`;
      raf2d.worst = 0;
      rows = [['view', '2D (DOM)'], ['3D engine', host.state3d], ['JS heap', mem ? `${fmt(mem.usedJSHeapSize / 1e6)} MB` : 'n/a']];
    }
    rows.push(['engine', eng]);
    const evalTxt = lastInfo ? (lastInfo.mate != null ? `M${lastInfo.mate}` : `${((lastInfo.scoreCp ?? 0) / 100).toFixed(2)}`) : '–';
    rows.push(['last search', lastInfo ? `d${lastInfo.depth} ${evalTxt} ${fmt(lastThinkMs)}ms` : '–']);
    grid.replaceChildren(...rows.flatMap(([k, v]) => {
      const a = document.createElement('span'); a.textContent = k;
      const b = document.createElement('span'); b.textContent = v; b.title = v;
      return [a, b];
    }));
  }
  if (!v3) return;
  const s = v3.stats();
  const now = performance.now();
  if (prefs.quality === 'auto' && !s.idle && s.fps > 0 && now - lastAutoChange > 6000) {
    if (s.fps < 42) {
      autoLowSince ||= now;
      if (now - autoLowSince > 4000 && v3.quality !== 'low') {
        v3.setQuality(v3.quality === 'high' ? 'medium' : 'low');
        lastAutoChange = now; autoLowSince = 0;
      }
    } else autoLowSince = 0;
  }
}

// ---------------------------------------------------------------- site navigation

type NavGroup = 'play' | 'puzzles' | 'learn' | 'watch' | 'social' | 'more';
/** Every menu entry, and the section it belongs to. */
const GO_GROUP: Record<string, NavGroup> = {
  quick: 'play', online: 'play', bots: 'play', friend: 'play', resume: 'play',
  puzzles: 'puzzles', daily: 'puzzles', mistakes: 'puzzles',
  openings: 'learn', analysis: 'learn', coach: 'learn',
  bot: 'watch', tournaments: 'watch', players: 'social', import: 'social', account: 'more', gallery: 'more', settings: 'more', install: 'more', connectEngine: 'more',
};
const QUICK_TCS = ['1+0', '3+2', '5+0', '10+0', '15+10', '30+20'];

function setNavActive(g: NavGroup) {
  for (const b of document.querySelectorAll<HTMLElement>('.sn-item[data-nav], #tabbar [data-nav]')) b.classList.toggle('on', b.dataset.nav === g);
}
function closeFlyouts() { for (const g of document.querySelectorAll('.sn-group.open')) g.classList.remove('open'); }

/** Run a menu entry from any screen: a running game is parked first exactly as the home button does. */
function go(action: string) {
  const group = GO_GROUP[action];
  if (!group) return;
  closeFlyouts(); closeSheets();
  const atHome = () => { if (screen !== 'home') goHome(); };
  switch (action) {
    case 'quick': atHome(); $('quickBtn').click(); break;
    case 'online': atHome(); $('onlineBtn').click(); break;
    case 'bots': atHome(); $('newBtn').click(); break;
    case 'friend': atHome(); $('friendBtn').click(); break;
    case 'resume': if (screen !== 'game') $('resumeBtn').click(); break;
    case 'puzzles': atHome(); $('puzzlesBtn').click(); break;
    case 'daily': atHome(); $('dailyBtn').click(); break;
    case 'mistakes': {
      const key = playerKey(names.me);
      const due = dueCards(loadCards(key), Date.now());
      if (due.length) { atHome(); puzzles.startDrill(due, (id, ok) => recordAnswer(key, id, ok)); }
      else toast(t('coach.noDue'), 3600);
      break;
    }
    case 'openings': atHome(); $('openingsBtn').click(); break;
    case 'analysis': atHome(); $('analysisBtn').click(); break;
    case 'coach': case 'players': saveGame(); location.href = './player'; return;
    case 'import': saveGame(); location.href = './player?import=1'; return;
    case 'games': saveGame(); location.href = './player?view=games'; return;
    case 'connectEngine': saveGame(); location.href = './connect'; return;
    case 'bot': openSheet('botSheet'); void loadBotStatus(); break;
    case 'tournaments': openSheet('tournamentsSheet'); break;
    case 'account': account?.open(); break;
    case 'gallery': $('galleryBtn').click(); break;
    case 'settings': $('homeSettingsBtn').click(); break;
    case 'install': $('installBtn').click(); break;
  }
  setNavActive(group === 'more' ? (screen === 'home' ? 'play' : group) : group);
}

function openNavSheet(group: NavGroup) {
  const fly = document.querySelector<HTMLElement>(`.sn-item[data-nav="${group}"] + .sn-fly`);
  if (!fly) return;
  $('navSheetTitle').textContent = fly.querySelector('b')?.textContent ?? '';
  const list = $('navSheetList');
  list.className = 'nav-list';
  list.replaceChildren(...[...fly.querySelectorAll<HTMLElement>('button[data-go], .note')].filter((b) => !b.hidden).map((b) => b.cloneNode(true)));
  openSheet('navSheet');
}

function renderQuickTimes() {
  const box = $('homeTimes');
  if (!box.childElementCount) {
    box.replaceChildren(...QUICK_TCS.map((id) => {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.v = id; b.dir = 'ltr';
      b.textContent = id;
      b.onclick = () => { sound.ui(); prefs.quickTc = id; store.set('quickTc', id); renderQuickTimes(); };
      return b;
    }));
  }
  for (const b of box.querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', b.dataset.v === prefs.quickTc);
  const tc = timeControlById(prefs.quickTc);
  $('quickBtn').innerHTML = '';
  $('quickBtn').append(`${t('home.start')} `, Object.assign(document.createElement('small'), { textContent: t('home.minutesShort', { mins: Math.round(tc.initialMs / 60000) }) }));
  const q = document.querySelector<HTMLElement>('[data-go=quick]');
  if (q) q.textContent = t('home.quickTc', { tc: tc.name });
}

function bindNav() {
  document.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    const goBtn = el.closest<HTMLElement>('[data-go]');
    if (goBtn?.dataset.go) { sound.ui(); go(goBtn.dataset.go); return; }
    const nav = el.closest<HTMLElement>('[data-nav]');
    if (nav?.dataset.nav) {
      const g = nav.dataset.nav as NavGroup | 'home';
      if (nav.tagName === 'A') e.preventDefault();
      sound.ui();
      if (g === 'home' || (g === 'play' && nav.classList.contains('sn-item'))) { closeFlyouts(); if (g === 'play' && screen === 'game') return; goHome(); return; }
      if (nav.closest('#tabbar')) { openNavSheet(g); return; }
      const grp = nav.closest('.sn-group');
      const wasOpen = grp?.classList.contains('open');
      closeFlyouts();
      if (grp && !wasOpen) grp.classList.add('open');
      return;
    }
    if (!el.closest('.sn-group')) closeFlyouts();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFlyouts(); });
}

// ---------------------------------------------------------------- ledger home (approved designs)
async function loadBotStatus(): Promise<void> {
  const set = (id: string, v: string) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  // The sidebar row and the bot cards always tell the same story. The 24/7
  // Worker's public status is the primary source for "running now": it is
  // not subject to Lichess rate limits (429) from the visitor's browser.
  // Lichess only enriches the card (games, rating, playing) when it answers;
  // its failure must never turn a running bot into "could not load".
  const paint = (card: string, side: string, live: boolean | null) => {
    set('ledgerBotStatus', card); set('botSheetStatus', card); set('snBotState', side);
    const dot = document.getElementById('snBotDot');
    if (dot) dot.style.background = live === null ? '#8a7a5f' : live ? '#67A25D' : '#b05548';
  };
  paint(t('ledger.botLoading'), t('nav.botCheck'), null);
  const workerStatus = (async (): Promise<'running' | 'waiting-secret' | null> => {
    try {
      const res = await fetch('/api/bot-status', { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const body = await res.json() as { status?: string };
      return body.status === 'running' || body.status === 'waiting-secret' || body.status === 'waiting_secret'
        ? (body.status === 'running' ? 'running' : 'waiting-secret') : null;
    } catch { return null; }
  })();
  const lichessDetails = (async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch('https://lichess.org/api/user/chessarab-bot', { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(String(res.status));
        return await res.json() as { count?: { all?: number }; perfs?: Record<string, { rating?: number; games?: number }>; online?: boolean; playing?: boolean };
      } catch {
        if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    return null;
  })();
  const worker = await workerStatus;
  if (worker === 'running') paint(t('ledger.botOnline'), t('nav.botNow'), true);
  else if (worker === 'waiting-secret') paint(t('ledger.botOffline'), t('ledger.botOffline'), false);
  const u = await lichessDetails;
  if (u) {
    const ratings = Object.values(u.perfs ?? {}).map((x) => x.rating ?? 0).filter(Boolean);
    set('ledgerBotGames', String(u.count?.all ?? '—')); set('botSheetGames', String(u.count?.all ?? '—'));
    const best = ratings.length ? String(Math.max(...ratings)) : '—';
    set('ledgerBotRating', best); set('botSheetRating', best);
    if (u.playing) paint(t('ledger.botPlaying'), t('nav.botNow'), true);
    else if (worker === null) {
      const live = !!u.online;
      paint(live ? t('ledger.botOnline') : t('ledger.botOffline'),
        live ? t('nav.botNow') : t('ledger.botOffline'), live);
    }
    return;
  }
  // Lichess did not answer (often 429): keep the Worker's verdict. Only when
  // neither source answered is "could not load" honest.
  if (worker === null) paint(t('ledger.botFail'), t('ledger.botFail'), null);
}
async function renderLedgerHome(): Promise<void> {
  const set = (id: string, v: string) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const pz = store.get<{ rating?: number; streak?: number }>('puzzles', {});
  set('ledgerStatPuzzle', String(pz.rating ?? 1200)); set('ledgerStatStreak', String(pz.streak ?? 0));
  set('ledgerPuzzleRating', String(pz.rating ?? 1200)); set('ledgerPuzzleStreak', String(pz.streak ?? 0));
  try {
    const key = playerKey(names.me);
    const mine = (await allRecords()).filter((r) => r.humans.some((c) => playerKey(r.owners?.[c] ?? r.names[c]) === key));
    set('ledgerStatGames', String(mine.length));
    const wins = mine.filter((r) => r.humans.some((c) => playerKey(r.owners?.[c] ?? r.names[c]) === key && r.result.winner === c)).length;
    set('ledgerStatWin', mine.length ? `${Math.round((wins / mine.length) * 100)}%` : '—');
    const body = document.getElementById('ledgerRecentBody');
    if (body && mine.length) {
      const table = document.createElement('table');
      const head = document.createElement('thead');
      head.innerHTML = `<tr><th>#</th><th>${t('ledger.opponent')}</th><th>${t('ledger.result')}</th><th>${t('ledger.date')}</th></tr>`;
      const tb = document.createElement('tbody');
      mine.slice(0, 6).forEach((r, i) => {
        const c = r.humans.find((x) => playerKey(r.owners?.[x] ?? r.names[x]) === key) ?? 'w';
        const tr = document.createElement('tr');
        const cells = [String(i + 1).padStart(2, '0'), r.names[c === 'w' ? 'b' : 'w'], r.result.score, new Date(r.endedAt).toLocaleDateString(getLanguage() === 'ar' ? 'ar' : 'en')];
        cells.forEach((v, j) => { const td = document.createElement('td'); td.textContent = v; if (j === 2) td.className = r.result.winner === c ? 'win' : r.result.winner ? 'loss' : ''; tr.append(td); });
        tb.append(tr);
      });
      table.append(head, tb); body.replaceChildren(table);
    }
  } catch { /* archive unavailable: the register keeps its honest empty state */ }
}

// ---------------------------------------------------------------- boot

async function boot() {
  // The pre-paint inline script normally sets the skin class, but it is allowed
  // by an exact CSP hash: if that hash ever drifts, the script is blocked and
  // classic.css (scoped under html.skin-classic) never applies, which breaks
  // the whole layout and board geometry. Re-apply here so the page self-heals.
  const skin = store.get<string>('skin', 'classic') === 'walnut' ? 'walnut' : 'classic';
  document.documentElement.classList.toggle('skin-classic', skin === 'classic');
  document.documentElement.classList.toggle('skin-walnut', skin === 'walnut');
  setLanguage(store.get<string>('language', 'ar'));
  applyStatic();
  const params = new URLSearchParams(location.search);
  host.onSwitch = onHostSwitch;
  host.b2.setTheme(prefs.theme2d);
  host.b2.setCoordinates(prefs.coords);
  host.b2.animations = prefs.anim2d;
  host.showHints = prefs.hints;
  document.body.classList.add('mode-2d');
  bindGestures();
  bindSettings();
  bindUi();
  const saved = GameSession.restore(store.get('game', null));
  if (saved) session = saved;
  await host.setPosition(session ? piecesMap() : startPieces(), false);
  if (session) { const lm = session.lastMove; host.markLastMove(lm?.from ?? null, lm?.to ?? null); }
  updateHome();
  void renderLedgerHome();
  void loadBotStatus();
  updateModeButtons();
  layout();
  // 2D is ready: no waiting for any 3D download.
  $('loadBar').style.width = '100%';
  $('loading').classList.add('done');
  setTimeout(() => { $('loading').hidden = true; }, 800);
  setInterval(gameTick, 100);
  setInterval(updateHud, 500);
  // 3D (Babylon + packs, several MB) never loads on the home screen, even for a
  // returning player who chose it: it starts when a game actually begins.

  const auth = await lichess.handleRedirect();
  if (auth === 'ok') { toast(t('on.loginOk'), 2500); openSheet('onlineSheet'); }
  else if (auth === 'denied' || auth === 'error') toast(t('on.loginFail'), 3500);
  if (lichess.loggedIn) {
    if (!lichess.user) lichess.fetchAccount().catch(() => undefined);
    startEvents();
    // Resume a running online game after a reload.
    lichess.ongoing().then((g) => { const live = g.find((x) => x.speed !== 'correspondence'); if (live && screen === 'home') void startOnline(live.gameId); }).catch(() => undefined);
  }
  // Links from the personal coach on the player page.
  const train = params.get('train');
  if (train && (PUZZLE_CATS as readonly string[]).includes(train)) void puzzles.start(train as PuzzleCat);
  const drill = params.get('drill');
  if (drill) {
    const due = dueCards(loadCards(drill), Date.now());
    if (due.length) puzzles.startDrill(due, (id, ok) => recordAnswer(drill, id, ok));
    else toast(t('coach.noDueToday'), 3200);
  }
  // Account (sign-in and history in the account), when the build is configured for it.
  account = initAccount({
    gameServer: GAME_SERVER, openSheet, toast, myName: () => names.me,
    // Say hello again so the server sees the sign-in (or its end).
    onSignedChange: () => { if (arab) arab.close(); if (GAME_SERVER) arabClient(); },
  });
  // An invitation link from a friend, or a game still running on our server after a reload.
  const join = params.get('join');
  if (join && GAME_SERVER) { arabClient()?.join(join); history.replaceState(null, '', location.pathname); }
  else if (GAME_SERVER && (readServerToken() || account.auth?.signedIn)) arabClient();
  const goTo = params.get('go');
  if (goTo && goTo in GO_GROUP) go(goTo);
  if (params.has('play')) startGame({ mode: 'ai', humanColor: 'w', level: 3, tc: params.get('tc') ?? 'none', manualClock: false });
  // Test hook only: dev builds, or an explicit ?e2e=1 flag (the e2e suite drives the
  // production build through it). Never exposed to ordinary visitors.
  if (import.meta.env.DEV || params.get('e2e') === '1') (window as unknown as { __arabChess: unknown }).__arabChess = {
    host, get view() { return host.v3; }, get session() { return session; }, get engineState() { return engineState; },
    startGame, undo, goHome, setBoardMode, openAnalysis, puzzles, openings,
    move: (f: Square, t2: Square, p?: PieceType) => commitMove(f, t2, p, false),
    setVenue: (id: VenueId) => { host.v3?.setVenue(id); applyVenueSound(); },
    get premove() { return premove; },
  };
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => {
    // updateViaCache 'none': the worker script itself is never served from HTTP
    // cache, so a new build's worker (and cache version) arrives immediately.
    void navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update()).catch(() => undefined);
    // When a new worker takes control, reload once so the page runs the new build.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || sessionStorage.getItem('arab-chess:sw-reloaded')) return;
      reloaded = true; sessionStorage.setItem('arab-chess:sw-reloaded', '1'); location.reload();
    });
  });
}

/**
 * A browser can keep running an older build (an in-app browser's cache, an installed app, a stale service worker).
 * Ask the server which build is live; if it is not this one, update the service worker and reload once.
 */
async function ensureLatestBuild() {
  if (!import.meta.env.PROD) return;
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const live = ((await res.json()) as { version?: string }).version;
    if (!live || live === __APP_VERSION__) { sessionStorage.removeItem('arab-chess:reloaded-for'); return; }
    if (sessionStorage.getItem('arab-chess:reloaded-for') === live) return; // tried once already this session
    sessionStorage.setItem('arab-chess:reloaded-for', live);
    // Fetch the new service worker and reload; nothing is wiped here.
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    location.reload();
  } catch { /* offline: keep playing on this build */ }
}
document.getElementById('appVersion')!.textContent = `${__APP_VERSION__} · ${__APP_BUILT__}`;
void ensureLatestBuild();

// Ledger top strip clock (the manager-ledger designs carry a live date/time).
(() => {
  const el = document.getElementById('ledgerClock');
  if (!el) return;
  const tick = () => {
    const d = new Date();
    el.textContent = d.toLocaleDateString('ar', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      + ' · ' + d.toLocaleTimeString('en-GB', { hour12: false });
  };
  tick(); setInterval(tick, 1000);
})();

void boot();
