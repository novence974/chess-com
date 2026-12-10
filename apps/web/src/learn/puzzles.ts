/**
 * Tactical puzzle trainer. Puzzles come from the open Lichess puzzle database (CC0), packed
 * per motif and loaded on demand; the Lichess Daily Puzzle is fetched live when online.
 * Rating and streak are kept on the device.
 */
import { ChessGame, parsePgn, type Color, type Square } from '@arab-chess/chess-core';
import { t, type Key } from '../i18n';
import { fetchDailyPuzzleRaw } from '../online/lichess';
import { el, figurine, showGame, type Activity, type LearnCtx } from './ctx';

export const PUZZLE_CATS = ['mix', 'mate1', 'mate2', 'mate3', 'fork', 'pin', 'skewer', 'discovered', 'sacrifice', 'hanging', 'backrank', 'deflection', 'endgame'] as const;
export type PuzzleCat = typeof PUZZLE_CATS[number];

type Raw = [id: string, fen: string, moves: string, rating: number, themes: string];
interface Puzzle { id: string; fen: string; moves: string[]; rating: number; themes: string[]; daily?: boolean }

/** A position from the player's own games (mistake memory) drilled like a puzzle. */
export interface DrillCard { id: string; fen: string; moves: string[]; why?: string; fix?: string }
interface Drill { cards: DrillCard[]; i: number; answered: boolean; onAnswer(id: string, correct: boolean): void }

interface Stats { rating: number; streak: number; best: number; solved: string[]; played: number }

const cache = new Map<string, Raw[]>();
async function loadCat(cat: PuzzleCat): Promise<Raw[]> {
  const hit = cache.get(cat);
  if (hit) return hit;
  const res = await fetch(new URL(`data/puzzles/${cat}.json`, document.baseURI));
  if (!res.ok) throw new Error(`puzzles ${res.status}`);
  const list = await res.json() as Raw[];
  cache.set(cat, list);
  return list;
}

export class PuzzleTrainer implements Activity {
  readonly id = 'puzzle';
  private game = new ChessGame();
  private pz: Puzzle | null = null;
  private step = 0; // index into pz.moves of the next expected move
  private failed = false;
  private hints = 0;
  private done = false;
  private cat: PuzzleCat = 'mix';
  private last: { from: Square; to: Square } | null = null;
  private side: Color = 'w';
  private timer = 0;
  private stats: Stats;
  private drill: Drill | null = null;

  constructor(private ctx: LearnCtx) {
    this.stats = ctx.store.get<Stats>('puzzles', { rating: 1200, streak: 0, best: 0, solved: [], played: 0 });
  }

  gestures = {
    canPick: (sq: string) => {
      if (!this.pz || this.done || this.game.turn !== this.side) return false;
      return this.game.pieceAt(sq as Square)?.color === this.side;
    },
    targets: (sq: string) => this.game.legalTargets(sq as Square),
    onMove: (from: string, to: string) => { void this.userMove(from as Square, to as Square); },
    onPickUp: (sq: string) => { this.ctx.sound.lift(this.game.pieceAt(sq as Square)?.type ?? 'p'); },
  };

  async start(cat: PuzzleCat): Promise<void> {
    this.drill = null;
    this.cat = cat;
    this.ctx.panel.setTitle(t('pz.title'), t(`pz.cat.${cat}` as Key));
    this.ctx.panel.setText(t('pz.loading'));
    this.ctx.panel.setActions([]);
    this.ctx.enter(this, 'w');
    try { await this.next(); } catch { this.ctx.panel.setText(t('on.network'), 'bad'); }
  }

  /** Mistake memory: replay the player's own errors until they find the right move. */
  startDrill(cards: DrillCard[], onAnswer: (id: string, correct: boolean) => void): void {
    this.drill = { cards, i: 0, answered: false, onAnswer };
    this.ctx.panel.setTitle('مراجعة أخطائي', `${cards.length} موقف من مبارياتك`);
    this.ctx.enter(this, 'w');
    this.loadDrill();
  }

  private loadDrill(): void {
    const d = this.drill!;
    const c = d.cards[d.i];
    if (!c) {
      this.pz = null; this.done = true;
      this.ctx.panel.setText('انتهت المراجعة. المواقف التي أخطأت فيها ستعود غداً، والتي حللتها تعود بعد أيام أطول.', 'good');
      this.ctx.panel.setExtra([]);
      this.ctx.panel.setActions([{ label: t('pz.next'), primary: true, onClick: () => void this.start('mix') }]);
      return;
    }
    d.answered = false;
    this.ctx.panel.setSub(`${d.i + 1} / ${d.cards.length}`);
    // One-move cards (the error was the game's first move) have no opponent move to show first.
    if (c.moves.length === 1) {
      const g = new ChessGame(c.fen);
      this.load({ id: c.id, fen: c.fen, moves: c.moves, rating: 0, themes: [], daily: true }, g.turn);
    } else this.load({ id: c.id, fen: c.fen, moves: c.moves, rating: 0, themes: [], daily: true });
  }

  private drillAnswer(correct: boolean): void {
    const d = this.drill;
    if (!d || d.answered || !d.cards[d.i]) return;
    d.answered = true;
    d.onAnswer(d.cards[d.i]!.id, correct);
  }

  async daily(): Promise<void> {
    this.ctx.panel.setTitle(t('pz.daily'));
    this.ctx.panel.setText(t('pz.loading'));
    this.ctx.enter(this, 'w');
    try {
      const d = await fetchDailyPuzzleRaw();
      const parsed = parsePgn(d.pgn);
      // The puzzle starts after `initialPly` + 1 plies; the last of them is the opponent's move we animate.
      const g = new ChessGame(parsed.startFen);
      for (const m of parsed.moves.slice(0, d.initialPly)) g.moveUci(m);
      const opp = parsed.moves[d.initialPly]!;
      this.load({ id: d.id, fen: g.fen, moves: [opp, ...d.solution], rating: d.rating, themes: d.themes, daily: true });
    } catch {
      this.ctx.toast(t('pz.dailyFail'), 4200);
      await this.start('mix');
    }
  }

  private async next(): Promise<void> {
    if (this.drill) { this.drillAnswer(false); this.drill.i++; this.loadDrill(); return; }
    const list = await loadCat(this.cat);
    const solved = new Set(this.stats.solved);
    const r = this.stats.rating;
    // Near the player's level, a little randomness, never a puzzle already solved.
    const fresh = list.filter((p) => !solved.has(p[0]));
    const pool = fresh.length ? fresh : list;
    const near = pool.filter((p) => Math.abs(p[3] - r) < 220);
    const pickFrom = near.length >= 5 ? near : [...pool].sort((a, b) => Math.abs(a[3] - r) - Math.abs(b[3] - r)).slice(0, 20);
    const p = pickFrom[Math.floor(Math.random() * pickFrom.length)]!;
    this.load({ id: p[0], fen: p[1], moves: p[2].split(' '), rating: p[3], themes: p[4].split(' ') });
  }

  private load(p: Puzzle, solver?: Color): void {
    this.pz = p; this.step = 0; this.failed = false; this.hints = 0; this.done = false; this.last = null;
    this.game = new ChessGame(p.fen);
    // The first move is the opponent's: the solver plays the other colour (unless told otherwise).
    this.side = solver ?? (this.game.turn === 'w' ? 'b' : 'w');
    this.ctx.host.setArrows([]);
    this.ctx.host.setOrientation(this.side);
    void showGame(this.ctx.host, this.game, null);
    this.ctx.panel.setText(t('pz.findBest'));
    this.renderInfo();
    this.renderActions();
    clearTimeout(this.timer);
    if (this.game.turn !== this.side) this.timer = window.setTimeout(() => void this.autoplay(), 650);
    else this.ctx.panel.setText(t('pz.yourMove', { side: this.side === 'w' ? t('white') : t('black') }));
  }

  /** Play the opponent's move (the first move, and each reply). */
  private async autoplay(): Promise<void> {
    const pz = this.pz; if (!pz) return;
    const uci = pz.moves[this.step];
    if (!uci) return;
    const r = this.game.moveUci(uci);
    if (!r) return;
    this.step++;
    this.last = { from: r.from, to: r.to };
    await this.ctx.host.animateMove({ ...r }, false);
    this.ctx.host.setCheck(this.game.inCheck ? this.kingSquare() : null);
    this.playSound(r.captured != null);
    this.ctx.panel.setText(this.step === 1 ? t('pz.yourMove', { side: this.side === 'w' ? t('white') : t('black') }) : t('pz.correct'), this.step === 1 ? '' : 'good');
  }

  private kingSquare(): Square | null {
    for (const [sq, p] of this.game.pieces()) if (p.type === 'k' && p.color === this.game.turn) return sq;
    return null;
  }

  private playSound(capture: boolean): void {
    const s = this.ctx.sound;
    if (capture) s.capture(this.ctx.host.pieceBody);
    s.place({ piece: 'p', board: this.ctx.host.boardSound, body: this.ctx.host.pieceBody, surface: 'board', force: 0.8 });
  }

  private async userMove(from: Square, to: Square): Promise<void> {
    const pz = this.pz; if (!pz || this.done) return;
    const expected = pz.moves[this.step]!;
    const promo = this.game.isPromotion(from, to) ? (expected[4] as 'q' | undefined) ?? 'q' : undefined;
    const r = this.game.move(from, to, promo);
    if (!r) { await showGame(this.ctx.host, this.game, this.last); return; }
    const fromGesture = this.ctx.host.lastGestureWasDrag;
    await this.ctx.host.animateMove({ ...r }, fromGesture);
    this.playSound(r.captured != null);
    this.ctx.host.setArrows([]);
    // Any checkmate is a correct final answer, even if it is not the stored one.
    const mate = this.game.status().kind === 'checkmate';
    if (r.uci === expected || mate) {
      this.step++;
      this.last = { from: r.from, to: r.to };
      this.ctx.host.setCheck(this.game.inCheck ? this.kingSquare() : null);
      this.ctx.haptic(10);
      if (this.step >= pz.moves.length || mate) return this.solved();
      this.ctx.panel.setText(t('pz.correct'), 'good');
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.autoplay(), 420);
      return;
    }
    // Wrong: show it briefly, then take it back.
    this.ctx.haptic([20, 40, 20]);
    this.fail();
    this.ctx.panel.setText(t('pz.wrong'), 'bad');
    setTimeout(async () => { this.game.undo(); await showGame(this.ctx.host, this.game, this.last, true); }, 550);
    this.renderActions();
  }

  private fail(): void {
    if (this.failed || !this.pz) return;
    this.failed = true;
    this.drillAnswer(false);
    if (!this.pz.daily) this.updateRating(false);
  }

  private solved(): void {
    const pz = this.pz!;
    this.done = true;
    if (!this.failed && this.hints === 0 && !pz.daily) this.updateRating(true);
    if (!this.stats.solved.includes(pz.id)) { this.stats.solved.push(pz.id); if (this.stats.solved.length > 4000) this.stats.solved.splice(0, 500); }
    this.save();
    this.drillAnswer(!this.failed && this.hints === 0);
    const fix = this.drill?.cards[this.drill.i]?.fix;
    this.ctx.panel.setText(`${this.failed || this.hints ? t('pz.solved') : `${t('pz.solved')} ✓`}${fix ? ` ${fix}` : ''}`, 'good');
    this.ctx.sound.gameEnd('win');
    this.renderInfo();
    this.renderActions();
  }

  private updateRating(win: boolean): void {
    const s = this.stats, pr = this.pz!.rating;
    const expected = 1 / (1 + 10 ** ((pr - s.rating) / 400));
    const k = s.played < 20 ? 40 : 20;
    s.rating = Math.max(400, Math.round(s.rating + k * ((win ? 1 : 0) - expected)));
    s.played++;
    s.streak = win ? s.streak + 1 : 0;
    s.best = Math.max(s.best, s.streak);
    this.save();
    this.renderInfo();
  }

  private save(): void { this.ctx.store.set('puzzles', this.stats); }

  private renderInfo(): void {
    const pz = this.pz;
    if (this.drill) {
      const c = this.drill.cards[this.drill.i];
      this.ctx.panel.setExtra(c?.why ? [el('p', 'note', `في مباراتك: ${c.why}`)] : []);
      return;
    }
    const chips = [t('pz.rating', { r: this.stats.rating }), t('pz.streak', { n: this.stats.streak })];
    if (pz) chips.push(t('pz.puzzleRating', { r: pz.rating }));
    const wrap = el('div', 'chips-row');
    for (const c of chips) wrap.append(el('span', 'chip', c));
    if (this.done && pz) { const a = el('a', 'chip link', 'Lichess ↗'); a.setAttribute('href', `https://lichess.org/training/${pz.id}`); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); wrap.append(a); }
    this.ctx.panel.setExtra([wrap]);
  }

  private renderActions(): void {
    const acts = this.done
      ? [{ label: t('pz.next'), primary: true, onClick: () => void this.next() }, { label: t('an.title'), onClick: () => this.analyse() }]
      : [
        { label: t('pz.hint'), onClick: () => this.hint() },
        { label: t('pz.solution'), onClick: () => void this.showSolution() },
        { label: t('pz.next'), onClick: () => { this.fail(); void this.next(); } },
      ];
    this.ctx.panel.setActions(acts);
  }

  private hint(): void {
    const pz = this.pz; if (!pz || this.done) return;
    const m = pz.moves[this.step]!;
    this.hints++;
    this.fail();
    if (this.hints === 1) {
      this.ctx.host.setArrows([{ from: m.slice(0, 2), to: m.slice(0, 2), color: 'gold' }]);
      this.ctx.host.b2.setPremove(null, null);
      this.ctx.host.markLastMove(m.slice(0, 2), m.slice(0, 2));
      this.ctx.panel.setText(`${t('pz.hint1')} (${pieceName(this.game.pieceAt(m.slice(0, 2) as Square)?.type)})`);
    } else {
      this.ctx.host.setArrows([{ from: m.slice(0, 2), to: m.slice(2, 4), color: 'green' }]);
      this.ctx.panel.setText(t('pz.hint2'));
    }
  }

  /** Walk through the rest of the solution, one tap per move. */
  private async showSolution(): Promise<void> {
    const pz = this.pz; if (!pz) return;
    this.fail();
    this.done = true;
    const stepOnce = async () => {
      const uci = pz.moves[this.step];
      if (!uci) { this.ctx.panel.setActions([{ label: t('pz.next'), primary: true, onClick: () => void this.next() }, { label: t('an.title'), onClick: () => this.analyse() }]); return; }
      const san = this.game.sanOf(uci) ?? uci;
      const r = this.game.moveUci(uci)!;
      this.step++;
      this.last = { from: r.from, to: r.to };
      await this.ctx.host.animateMove({ ...r }, false);
      this.ctx.host.setCheck(this.game.inCheck ? this.kingSquare() : null);
      this.playSound(r.captured != null);
      this.ctx.panel.setText(`${t('pz.solution')}: ${figurine(san)}`);
      this.ctx.panel.setActions(this.step < pz.moves.length
        ? [{ label: t('pz.step'), primary: true, onClick: () => void stepOnce() }, { label: t('pz.next'), onClick: () => void this.next() }]
        : [{ label: t('pz.next'), primary: true, onClick: () => void this.next() }, { label: t('an.title'), onClick: () => this.analyse() }]);
    };
    await stepOnce();
    this.renderInfo();
  }

  private analyse(): void {
    const pz = this.pz; if (!pz) return;
    const g = new ChessGame(pz.fen);
    this.ctx.openAnalysis({ startFen: pz.fen, moves: pz.moves.slice(0, Math.max(1, this.step)), orientation: this.side, focusPly: 1 });
    void g;
  }

  async resync(): Promise<void> {
    this.ctx.host.setOrientation(this.side);
    await showGame(this.ctx.host, this.game, this.last);
  }

  leave(): void { clearTimeout(this.timer); this.ctx.host.setArrows([]); }

  get rating(): number { return this.stats.rating; }
}

function pieceName(p: string | undefined): string {
  return ({ k: 'الملك', q: 'الوزير', r: 'القلعة', b: 'الفيل', n: 'الحصان', p: 'البيدق' } as Record<string, string>)[p ?? ''] ?? '';
}
