/**
 * Free post-game analysis with محرك العرب running on the player's own device: an
 * evaluation for every position, Arabic move-quality badges, accuracy, an evaluation
 * graph, the engine's best move as an arrow, live deeper analysis of the position on
 * screen (including the player's own side lines), and "retry from the mistake".
 */
import { ChessGame, winChance, type Color, type Square } from '@arab-chess/chess-core';
import type { ChessEngine, SearchInfo } from '@arab-chess/engine';
import { t, type Key } from '../i18n';
import { el, figurine, showGame, type Activity, type LearnCtx } from './ctx';
import { classify } from './openings';

export type Quality = 'brilliant' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
const BADGE: Record<Quality, string> = { brilliant: '!!', best: '★', good: '✓', inaccuracy: '?!', mistake: '?', blunder: '??' };
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** White-POV centipawns from an engine line (side-to-move POV). Mates map to ±(2000..1900). */
export function whiteCp(info: { scoreCp?: number; mate?: number } | undefined, turn: Color): number | null {
  if (!info) return null;
  let v: number;
  if (info.mate != null) v = info.mate > 0 ? 2000 - info.mate * 5 : info.mate < 0 ? -2000 - info.mate * 5 : -2000;
  else if (info.scoreCp != null) v = info.scoreCp;
  else return null;
  return turn === 'w' ? v : -v;
}

/** Classify one move from the evaluations before and after it (both white POV). */
export function classifyMove(o: { mover: Color; before: number; after: number; played: string; best: string; sacrifice: boolean }): { q: Quality; loss: number } {
  const s = o.mover === 'w' ? 1 : -1;
  const wb = winChance(s * o.before), wa = winChance(s * o.after);
  const loss = Math.max(0, wb - wa);
  if (o.played === o.best || loss < 0.02) {
    if (o.played === o.best && o.sacrifice && wb < 0.95 && wa > 0.3) return { q: 'brilliant', loss };
    return { q: 'best', loss };
  }
  if (loss < 0.05) return { q: 'good', loss };
  if (loss < 0.10) return { q: 'inaccuracy', loss };
  if (loss < 0.15) return { q: 'mistake', loss };
  return { q: 'blunder', loss };
}

/** Lichess-style accuracy from the average win-chance loss of a side's moves. */
export function accuracy(losses: number[]): number | null {
  if (!losses.length) return null;
  const acc = losses.map((l) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * l * 100) - 3.1669)));
  return Math.round((acc.reduce((a, b) => a + b, 0) / acc.length) * 10) / 10;
}

interface Node { fen: string; san?: string; uci?: string; mover?: Color; eval?: number | null; best?: string; depth?: number; mate?: number; q?: Quality; loss?: number }

export class Analysis implements Activity {
  readonly id = 'analysis';
  private nodes: Node[] = [];
  private cursor = 0;
  private side: Color = 'w';
  private engine: ChessEngine | null = null;
  private running = false;
  private stopFlag = false;
  private live = 0;
  /** A side line the player is trying on the board: base ply + moves. */
  private variation: { base: number; g: ChessGame; moves: string[]; eval?: number | null; best?: string } | null = null;
  private retry: { ply: number } | null = null;
  private names = { w: t('white'), b: t('black') };
  private opening = '';
  private startFen = '';

  constructor(private ctx: LearnCtx) {}

  gestures = {
    canPick: (sq: string) => {
      const g = this.boardGame();
      return g.pieceAt(sq as Square)?.color === g.turn;
    },
    targets: (sq: string) => this.boardGame().legalTargets(sq as Square),
    onMove: (f: string, to: string) => { void this.userMove(f as Square, to as Square); },
    onPickUp: (sq: string) => this.ctx.sound.lift(this.boardGame().pieceAt(sq as Square)?.type ?? 'p'),
  };

  async start(o: { startFen: string; moves: string[]; names?: { w: string; b: string }; orientation?: Color; focusPly?: number }): Promise<void> {
    this.stop();
    this.startFen = o.startFen;
    const g = new ChessGame(o.startFen);
    this.nodes = [{ fen: g.fen }];
    for (const m of o.moves) {
      const mover = g.turn;
      const san = g.sanOf(m);
      const r = g.moveUci(m);
      if (!r || !san) break;
      this.nodes.push({ fen: g.fen, san, uci: r.uci, mover });
    }
    this.names = o.names ?? this.names;
    this.side = o.orientation ?? 'w';
    this.cursor = Math.min(o.focusPly ?? this.nodes.length - 1, this.nodes.length - 1);
    this.variation = null; this.retry = null;
    this.ctx.panel.setTitle(t('an.title'), `${this.names.w} – ${this.names.b}`);
    this.ctx.enter(this, this.side);
    await this.show(false);
    classify(o.startFen, o.moves).then((c) => { if (c) { this.opening = `${c.eco} · ${c.name}`; this.ctx.panel.setSub(this.opening); } }).catch(() => undefined);
    this.engine = await this.ctx.engine();
    if (!this.engine) { this.ctx.panel.setText(t('on.network'), 'bad'); return; }
    void this.runAll();
  }

  private boardGame(): ChessGame {
    if (this.variation) return this.variation.g;
    return new ChessGame(this.nodes[this.cursor]!.fen);
  }

  /** First pass: every position, quickly, then badges and accuracy. */
  private async runAll(): Promise<void> {
    const e = this.engine!;
    this.running = true; this.stopFlag = false;
    const movetime = this.ctx.isMobile ? 220 : 380;
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.stopFlag) break;
      const n = this.nodes[i]!;
      if (n.eval != null) continue;
      const g = new ChessGame(n.fen);
      const st = g.status();
      if (st.kind === 'checkmate') { n.eval = st.winner === 'w' ? 2000 : -2000; n.best = ''; }
      else if (st.kind === 'draw') { n.eval = 0; n.best = ''; }
      else {
        const res = await e.search(n.fen, { movetimeMs: movetime, depth: 18, skill: 20 }).catch(() => null);
        if (!res || this.stopFlag) break;
        n.eval = whiteCp(res.info, g.turn); n.best = res.bestMove; n.depth = res.info?.depth; n.mate = res.info?.mate;
      }
      this.grade(i); this.grade(i + 1);
      this.ctx.panel.setSub(t('an.running', { done: i + 1, total: this.nodes.length }));
      if (i === this.cursor || i === this.cursor + 1) this.render();
      if (i % 4 === 0) this.renderGraph();
    }
    this.running = false;
    if (!this.stopFlag) {
      this.ctx.panel.setSub(this.opening || t('an.done'));
      this.render();
      void this.deepen();
    }
  }

  private grade(i: number): void {
    const n = this.nodes[i], prev = this.nodes[i - 1];
    if (!n || !prev || n.eval == null || prev.eval == null || !n.uci || !n.mover) return;
    const g = new ChessGame(prev.fen);
    const piece = g.pieceAt(n.uci.slice(0, 2) as Square);
    const cap = g.pieceAt(n.uci.slice(2, 4) as Square);
    g.moveUci(n.uci);
    const opp: Color = n.mover === 'w' ? 'b' : 'w';
    // A sacrifice: a real piece left where the opponent can take it for less.
    const attacked = g.legalMovesUci().some((m) => m.slice(2, 4) === n.uci!.slice(2, 4));
    const sac = !!piece && VALUE[piece.type]! >= 3 && attacked && (VALUE[cap?.type ?? ''] ?? 0) + 1 < VALUE[piece.type]! && g.turn === opp;
    const r = classifyMove({ mover: n.mover, before: prev.eval, after: n.eval, played: n.uci, best: prev.best ?? '', sacrifice: sac });
    n.q = r.q; n.loss = r.loss;
  }

  /** Live, deeper analysis of the position on screen. */
  private async deepen(): Promise<void> {
    const e = this.engine; if (!e || this.running) return;
    const my = ++this.live;
    const v = this.variation;
    const fen = v ? v.g.fen : this.nodes[this.cursor]!.fen;
    const g = new ChessGame(fen);
    if (g.status().kind !== 'playing') return;
    const onInfo = (i: SearchInfo) => {
      if (my !== this.live || i.depth < 10) return;
      const ev = whiteCp(i, g.turn);
      if (v) { v.eval = ev; v.best = i.pv[0]; } else { const n = this.nodes[this.cursor]!; if ((n.depth ?? 0) < i.depth) { n.eval = ev; n.best = i.pv[0]; n.depth = i.depth; n.mate = i.mate; } }
      this.renderEval();
    };
    await e.search(fen, { movetimeMs: this.ctx.isMobile ? 1500 : 2500, skill: 20 }, onInfo).catch(() => null);
    if (my === this.live && !v) { this.grade(this.cursor); this.grade(this.cursor + 1); this.renderMoves(); }
  }

  private async show(animate = true): Promise<void> {
    const n = this.nodes[this.cursor]!;
    const g = new ChessGame(n.fen);
    const last = n.uci ? { from: n.uci.slice(0, 2), to: n.uci.slice(2, 4) } : null;
    await showGame(this.ctx.host, g, last, animate);
    this.render();
  }

  private async goto(i: number): Promise<void> {
    this.variation = null; this.retry = null;
    const prev = this.cursor;
    this.cursor = Math.max(0, Math.min(this.nodes.length - 1, i));
    const n = this.nodes[this.cursor]!;
    if (this.cursor === prev + 1 && n.uci) {
      const g = new ChessGame(this.nodes[prev]!.fen);
      const r = g.moveUci(n.uci)!;
      await this.ctx.host.animateMove({ ...r }, false);
      if (r.captured) this.ctx.sound.capture(this.ctx.host.pieceBody);
      this.ctx.sound.place({ piece: r.piece, board: this.ctx.host.boardSound, body: this.ctx.host.pieceBody, surface: 'board', force: 0.7 });
      this.ctx.host.setCheck(g.inCheck ? kingOf(g) : null);
      this.render();
    } else await this.show(true);
    if (!this.running) void this.deepen();
  }

  private async userMove(from: Square, to: Square): Promise<void> {
    const base = this.variation ? this.variation.g : new ChessGame(this.nodes[this.cursor]!.fen);
    const g = new ChessGame(base.fen);
    const r = g.move(from, to);
    if (!r) { await this.show(false); return; }
    await this.ctx.host.animateMove({ ...r }, this.ctx.host.lastGestureWasDrag);
    if (r.captured) this.ctx.sound.capture(this.ctx.host.pieceBody);
    this.ctx.sound.place({ piece: r.piece, board: this.ctx.host.boardSound, body: this.ctx.host.pieceBody, surface: 'board', force: 0.8 });
    this.ctx.host.setCheck(g.inCheck ? kingOf(g) : null);
    this.ctx.host.setArrows([]);
    // Playing the game's own next move just steps forward.
    const next = this.nodes[this.cursor + 1];
    if (!this.variation && next?.uci === r.uci && !this.retry) { this.cursor++; this.render(); if (!this.running) void this.deepen(); return; }
    if (this.retry && !this.variation) return this.judgeRetry(r.uci, g);
    if (this.variation) { this.variation.g = g; this.variation.moves.push(r.uci); }
    else this.variation = { base: this.cursor, g, moves: [r.uci] };
    this.variation.eval = undefined; this.variation.best = undefined;
    this.render();
    if (!this.running) void this.deepen();
  }

  private async judgeRetry(uci: string, g: ChessGame): Promise<void> {
    const ply = this.retry!.ply;
    const before = this.nodes[ply - 1]!;
    const e = this.engine;
    this.ctx.panel.setText(t('loading'));
    const res = e ? await e.search(g.fen, { movetimeMs: this.ctx.isMobile ? 700 : 1000, skill: 20 }).catch(() => null) : null;
    const after = whiteCp(res?.info, g.turn) ?? 0;
    const r = classifyMove({ mover: before.fen.split(' ')[1] as Color, before: before.eval ?? 0, after, played: uci, best: before.best ?? '', sacrifice: false });
    const bestSan = new ChessGame(before.fen).sanOf(before.best ?? '') ?? '';
    if (r.loss < 0.04 || uci === before.best) {
      this.ctx.panel.setText(t('an.retryGood'), 'good'); this.ctx.haptic(12); this.ctx.sound.gameEnd('win');
    } else {
      this.ctx.panel.setText(t('an.retryBad', { san: figurine(bestSan) }), 'bad');
      if (before.best) this.ctx.host.setArrows([{ from: before.best.slice(0, 2), to: before.best.slice(2, 4), color: 'green' }]);
    }
    this.variation = { base: ply - 1, g, moves: [uci], eval: after };
    this.retry = null;
    this.renderActions();
  }

  private nextMistake(): void {
    for (let i = this.cursor + 1; i < this.nodes.length; i++) {
      const q = this.nodes[i]!.q;
      if ((q === 'mistake' || q === 'blunder' || q === 'inaccuracy') && (this.nodes[i]!.mover === this.side || this.side == null)) { void this.goto(i); return; }
    }
    for (let i = this.cursor + 1; i < this.nodes.length; i++) {
      const q = this.nodes[i]!.q;
      if (q === 'mistake' || q === 'blunder') { void this.goto(i); return; }
    }
    this.ctx.toast(t('an.noMistakes'));
  }

  private async startRetry(): Promise<void> {
    const ply = this.cursor;
    const n = this.nodes[ply]!;
    if (!n.uci) return;
    await this.goto(ply - 1);
    this.retry = { ply };
    this.ctx.panel.setText(t('an.retryPrompt', { san: figurine(n.san ?? '') }));
    this.ctx.host.setArrows([]);
    this.renderActions();
  }

  // ------------------------------------------------------------ rendering

  private render(): void { this.renderEval(); this.renderText(); this.renderMoves(); this.renderActions(); }

  private renderEval(): void {
    const v = this.variation;
    const n = this.nodes[this.cursor]!;
    const ev = v ? v.eval : n.eval;
    const best = v ? v.best : n.best;
    const turn = (v ? v.g.fen : n.fen).split(' ')[1] as Color;
    if (ev == null) { this.ctx.panel.setEval(0.5, '…', this.side === 'b'); }
    else {
      const label = Math.abs(ev) >= 1900 ? `#${Math.max(1, Math.round((2000 - Math.abs(ev)) / 5))}` : `${ev > 0 ? '+' : ''}${(ev / 100).toFixed(1)}`;
      this.ctx.panel.setEval(winChance(ev), label, this.side === 'b');
    }
    if (best && !this.retry) {
      const arrows = [{ from: best.slice(0, 2), to: best.slice(2, 4), color: 'green' as const }];
      const played = !v ? this.nodes[this.cursor + 1] : undefined;
      if (played?.uci && played.uci !== best && played.q && played.q !== 'best' && played.q !== 'good') arrows.push({ from: played.uci.slice(0, 2), to: played.uci.slice(2, 4), color: 'red' as never });
      this.ctx.host.setArrows(arrows);
    } else this.ctx.host.setArrows([]);
    void turn;
  }

  private renderText(): void {
    if (this.retry) return;
    const v = this.variation;
    if (v) {
      const g = new ChessGame(this.nodes[v.base]!.fen);
      const s = v.moves.map((m) => { const san = g.sanOf(m) ?? m; g.moveUci(m); return figurine(san); }).join(' ');
      this.ctx.panel.setText(`↳ ${s}`);
      return;
    }
    const n = this.nodes[this.cursor]!;
    if (!n.san) { this.ctx.panel.setText(this.opening || t('op.start')); return; }
    const prev = this.nodes[this.cursor - 1]!;
    const no = `${Math.ceil(this.cursor / 2)}${n.mover === 'w' ? '.' : '...'}`;
    const parts = [`${no} ${figurine(n.san)}`];
    if (n.q) parts.push(`— ${t(`an.q.${n.q}` as Key)}`);
    if (n.q && n.q !== 'best' && n.q !== 'brilliant' && prev.best) {
      const bs = new ChessGame(prev.fen).sanOf(prev.best);
      if (bs) parts.push(`· ${t('an.best', { san: figurine(bs) })}`);
    }
    const tone = n.q === 'blunder' || n.q === 'mistake' ? 'bad' : n.q === 'brilliant' || n.q === 'best' ? 'good' : '';
    this.ctx.panel.setText(parts.join(' '), tone);
  }

  private renderMoves(): void {
    const graph = this.graphEl();
    const list = el('div', 'an-moves'); list.dir = 'ltr';
    for (let i = 1; i < this.nodes.length; i++) {
      const n = this.nodes[i]!;
      if (n.mover === 'w' || i === 1) list.append(el('span', 'no', `${Math.ceil(i / 2)}.${n.mover === 'b' && i === 1 ? '..' : ''}`));
      const b = el('button', `mv ${n.q ?? ''} ${i === this.cursor && !this.variation ? 'on' : ''}`); b.type = 'button';
      b.append(document.createTextNode(figurine(n.san ?? '')));
      if (n.q && n.q !== 'good') { const s = el('sup', `badge ${n.q}`, BADGE[n.q]); s.title = t(`an.q.${n.q}` as Key); b.append(s); }
      b.onclick = () => void this.goto(i);
      list.append(b);
    }
    const sum = this.summaryEl();
    this.ctx.panel.setExtra([graph, sum, list]);
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private renderGraph(): void { this.renderMoves(); }

  private graphEl(): SVGSVGElement {
    const W = 300, H = 56;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'an-graph'); svg.setAttribute('preserveAspectRatio', 'none');
    const n = this.nodes.length;
    const pts = this.nodes.map((nd, i) => `${(i / Math.max(1, n - 1)) * W},${H - winChance(nd.eval ?? 0) * H}`);
    svg.innerHTML = `<rect width="${W}" height="${H}" fill="#2b2724"/><polygon points="0,${H} ${pts.join(' ')} ${W},${H}" fill="#efe9dc"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#c9a24a55" stroke-width="1"/>`;
    for (let i = 1; i < n; i++) {
      const q = this.nodes[i]!.q;
      if (q === 'blunder' || q === 'mistake' || q === 'brilliant') {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', String((i / (n - 1)) * W)); c.setAttribute('cy', String(H - winChance(this.nodes[i]!.eval ?? 0) * H)); c.setAttribute('r', '3.2');
        c.setAttribute('fill', q === 'brilliant' ? '#26c2a3' : q === 'blunder' ? '#e0473a' : '#f0a23a');
        svg.append(c);
      }
    }
    const cur = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const x = (this.cursor / Math.max(1, n - 1)) * W;
    cur.setAttribute('x1', String(x)); cur.setAttribute('x2', String(x)); cur.setAttribute('y1', '0'); cur.setAttribute('y2', String(H)); cur.setAttribute('stroke', '#c9a24a'); cur.setAttribute('stroke-width', '2');
    svg.append(cur);
    svg.addEventListener('pointerdown', (e) => {
      const b = svg.getBoundingClientRect();
      const f = (e.clientX - b.left) / b.width;
      void this.goto(Math.round(f * (n - 1)));
    });
    return svg;
  }

  private summaryEl(): HTMLElement {
    const box = el('div', 'an-sum');
    for (const c of ['w', 'b'] as Color[]) {
      const mine = this.nodes.filter((n) => n.mover === c && n.loss != null);
      const acc = accuracy(mine.map((n) => n.loss!));
      const row = el('div', 'an-side');
      const dot = el('span', `dot ${c}`);
      row.append(dot, el('b', '', c === 'w' ? this.names.w : this.names.b), el('span', 'acc', acc == null ? '–' : `${t('an.accuracy')} ${acc}%`));
      const counts = el('span', 'counts');
      for (const q of ['brilliant', 'inaccuracy', 'mistake', 'blunder'] as Quality[]) {
        const k = mine.filter((n) => n.q === q).length;
        if (k) { const s = el('span', `badge ${q}`, `${k}${BADGE[q]}`); s.title = t(`an.q.${q}` as Key); counts.append(s); }
      }
      row.append(counts);
      box.append(row);
    }
    return box;
  }

  private renderActions(): void {
    const n = this.nodes[this.cursor]!;
    const bad = n.q === 'mistake' || n.q === 'blunder' || n.q === 'inaccuracy';
    const acts = [
      { label: '◀', onClick: () => void (this.variation ? this.goto(this.variation.base) : this.goto(this.cursor - 1)) },
      { label: '▶', primary: true, onClick: () => void this.goto(this.cursor + 1) },
      { label: t('an.nextMistake'), onClick: () => this.nextMistake() },
    ];
    if (bad && !this.variation) acts.push({ label: t('an.retry'), onClick: () => void this.startRetry() });
    acts.push({
      label: t('an.playFrom'), onClick: () => {
        const g = this.boardGame();
        this.ctx.startGame({ mode: 'ai', humanColor: g.turn, level: 5, tc: 'none', manualClock: false, fen: g.fen }, []);
      },
    });
    this.ctx.panel.setActions(acts);
  }

  async resync(): Promise<void> {
    this.ctx.host.setOrientation(this.side);
    const g = this.boardGame();
    const n = this.nodes[this.cursor]!;
    await showGame(this.ctx.host, g, !this.variation && n.uci ? { from: n.uci.slice(0, 2), to: n.uci.slice(2, 4) } : null);
    this.renderEval();
  }

  flip(): void { this.side = this.side === 'w' ? 'b' : 'w'; void this.resync(); }

  private stop(): void { this.stopFlag = true; this.live++; this.engine?.stop(); }
  leave(): void { this.stop(); this.ctx.host.setArrows([]); this.ctx.panel.setEval(null); }
}

function kingOf(g: ChessGame): Square | null {
  for (const [sq, p] of g.pieces()) if (p.type === 'k' && p.color === g.turn) return sq;
  return null;
}
