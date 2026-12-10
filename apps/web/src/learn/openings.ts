/**
 * Openings & defenses: the Arabic repertoire, an interactive drill for each line, and an
 * explorer that names every position from the open ECO book (lichess-org/chess-openings,
 * CC0) and shows live Lichess statistics when the player is logged in and online.
 */
import { ChessGame, START_FEN, type Color, type Square } from '@arab-chess/chess-core';
import { t } from '../i18n';
import { fetchExplorer } from '../online/lichess';
import { REPERTOIRE, type Opening } from './repertoire';
import { el, figurine, showGame, type Activity, type LearnCtx } from './ctx';

// ------------------------------------------------------------ ECO book

type BookRow = [eco: string, name: string, uci: string, epd: string];
interface Book { byEpd: Map<string, BookRow>; rows: BookRow[] }
let book: Book | null = null;
let bookLoading: Promise<Book | null> | null = null;

export function loadBook(): Promise<Book | null> {
  if (book) return Promise.resolve(book);
  bookLoading ??= fetch(new URL('data/openings.json', document.baseURI)).then((r) => r.json() as Promise<BookRow[]>).then((rows) => {
    const byEpd = new Map<string, BookRow>();
    for (const r of rows) byEpd.set(r[3], r);
    const b: Book = { byEpd, rows };
    book = b;
    return b;
  }).catch(() => { bookLoading = null; return null; });
  return bookLoading;
}

const epdOf = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Arabic names for the main families; the rest keep the international name. */
const FAMILY_AR: Record<string, string> = {
  'Italian Game': 'الافتتاح الإيطالي', 'Sicilian Defense': 'الدفاع الصقلي', 'Ruy Lopez': 'روي لوبيز', "Queen's Gambit Declined": 'مناورة الوزير المرفوضة',
  "Queen's Gambit Accepted": 'مناورة الوزير المقبولة', "Queen's Gambit": 'مناورة الوزير', 'French Defense': 'الدفاع الفرنسي', 'Caro-Kann Defense': 'دفاع كارو-كان',
  "King's Indian Defense": 'الدفاع الهندي الملكي', 'Scandinavian Defense': 'الدفاع الإسكندنافي', 'English Opening': 'الافتتاح الإنجليزي',
  'London System': 'نظام لندن', 'Nimzo-Indian Defense': 'الدفاع الهندي نيمزو', 'Petrov\'s Defense': 'الدفاع الروسي', 'Russian Game': 'الدفاع الروسي', 'Slav Defense': 'الدفاع السلافي',
  'Semi-Slav Defense': 'الدفاع شبه السلافي', "King's Gambit": 'مناورة الملك', 'Scotch Game': 'الافتتاح الاسكتلندي', 'Four Knights Game': 'افتتاح الأحصنة الأربعة',
  'Two Knights Defense': 'دفاع الحصانين', 'Pirc Defense': 'دفاع بيرتس', 'Modern Defense': 'الدفاع الحديث', 'Alekhine Defense': 'دفاع أليخين',
  'Dutch Defense': 'الدفاع الهولندي', 'Grünfeld Defense': 'دفاع غرونفيلد', "Queen's Indian Defense": 'الدفاع الهندي للوزير', 'Catalan Opening': 'الافتتاح الكتالوني',
  'Benoni Defense': 'دفاع بينوني', 'Vienna Game': 'الافتتاح الفييني', "Philidor Defense": 'دفاع فيليدور', 'Bishop\'s Opening': 'افتتاح الفيل',
  'Réti Opening': 'افتتاح ريتي', "King's Pawn Game": 'افتتاح بيدق الملك', "Queen's Pawn Game": 'افتتاح بيدق الوزير', 'Indian Defense': 'الدفاع الهندي',
  'Evans Gambit': 'مناورة إيفانز', 'Bird Opening': 'افتتاح بيرد', 'Nimzo-Larsen Attack': 'هجوم نيمزو-لارسن', 'Trompowsky Attack': 'هجوم ترومبوفسكي',
  'Center Game': 'افتتاح المركز', 'Danish Gambit': 'المناورة الدنماركية', 'Budapest Defense': 'دفاع بودابست', 'Benko Gambit': 'مناورة بنكو',
};

export function arabicOpeningName(name: string): string {
  const [fam, rest] = name.split(': ');
  const ar = FAMILY_AR[fam!];
  return ar ? (rest ? `${ar}: ${rest}` : ar) : name;
}

/** Name of the deepest book position reached by a game. */
export async function classify(startFen: string, moves: string[]): Promise<{ eco: string; name: string } | null> {
  if (startFen !== START_FEN) return null;
  const b = await loadBook();
  if (!b) return null;
  const g = new ChessGame();
  let found: BookRow | undefined;
  for (const m of moves.slice(0, 40)) {
    if (!g.moveUci(m)) break;
    found = b.byEpd.get(epdOf(g.fen)) ?? found;
  }
  return found ? { eco: found[0], name: arabicOpeningName(found[1]) } : null;
}

/** How many plies from the start stay inside the opening book (known theory). */
export async function bookDepth(startFen: string, moves: string[]): Promise<number> {
  if (startFen !== START_FEN) return 0;
  const b = await loadBook();
  if (!b) return 0;
  const g = new ChessGame();
  let depth = 0;
  for (let i = 0; i < Math.min(moves.length, 40); i++) {
    if (!g.moveUci(moves[i]!)) break;
    if (b.byEpd.has(epdOf(g.fen))) depth = i + 1;
    else if (i - depth >= 2) break;
  }
  return depth;
}

// ------------------------------------------------------------ hub UI (sheets)

export class OpeningsHub {
  constructor(private ctx: LearnCtx) {}

  openList(): void {
    const list = document.getElementById('openingList')!;
    const groups: [string, Opening['family']][] = [['1.e4', 'e4'], ['1.d4', 'd4'], ['افتتاحيات الجناح', 'flank']];
    list.replaceChildren(...groups.flatMap(([title, fam]) => [
      el('h3', 'list-h', title),
      ...REPERTOIRE.filter((o) => o.family === fam).map((o) => {
        const b = el('button', 'op-card');
        b.type = 'button';
        const head = el('div', 'op-head');
        head.append(el('b', '', o.name), el('span', 'eco', o.eco));
        b.append(head, el('span', 'op-meta', `${o.en} · ${o.side === 'w' ? 'للأبيض' : 'للأسود'} · ${o.level}`), el('span', 'op-sum', o.summary));
        b.onclick = () => { this.ctx.sound.ui(); this.openDetail(o); };
        return b;
      }),
    ]));
    const ex = document.getElementById('exploreBtn')!;
    ex.onclick = () => { this.ctx.closeSheets(); void new Explorer(this.ctx).start([]); };
    this.ctx.openSheet('openingsSheet');
  }

  openDetail(o: Opening): void {
    const d = document.getElementById('openingDetail')!;
    const sans = o.line.split(' ');
    const moveText = sans.map((s, i) => `${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}${figurine(s)}`).join(' ');
    const sec = (title: string, body: Node | string) => { const s = el('section', 'op-sec'); s.append(el('h4', '', title)); s.append(typeof body === 'string' ? el('p', '', body) : body); return s; };
    const ideas = el('ul', 'op-ideas'); for (const i of o.ideas) ideas.append(el('li', '', i));
    const nodes: Node[] = [
      el('p', 'op-sum', o.summary),
      (() => { const p = el('p', 'op-line', moveText); p.dir = 'ltr'; return p; })(),
      sec(t('op.ideas'), ideas), sec(t('op.planW'), o.planW), sec(t('op.planB'), o.planB),
    ];
    if (o.traps.length) {
      const box = el('div', 'op-traps');
      for (const tr of o.traps) {
        const c = el('div', 'trap');
        c.append(el('b', '', tr.title), el('p', '', tr.text));
        const btn = el('button', '', t('op.showTrap')); btn.type = 'button';
        btn.onclick = () => { this.ctx.closeSheets(); void new Explorer(this.ctx).start(toUci(tr.san.split(' ')), { title: tr.title, autoplay: true }); };
        c.append(btn); box.append(c);
      }
      nodes.push(sec(t('op.traps'), box));
    }
    d.replaceChildren(...nodes);
    document.getElementById('openingTitle')!.textContent = `${o.name} (${o.eco})`;
    document.getElementById('drillBtn')!.onclick = () => { this.ctx.closeSheets(); void new Drill(this.ctx, o).start(); };
    document.getElementById('drillPlayBtn')!.onclick = () => {
      this.ctx.closeSheets();
      this.ctx.startGame({ mode: 'ai', humanColor: o.side, level: 4, tc: 'none', manualClock: false }, toUci(sans));
    };
    document.getElementById('drillExploreBtn')!.onclick = () => { this.ctx.closeSheets(); void new Explorer(this.ctx).start(toUci(sans), { title: o.name }); };
    this.ctx.openSheet('openingDetailSheet');
  }
}

function toUci(sans: string[]): string[] {
  const g = new ChessGame();
  const out: string[] = [];
  for (const s of sans) { const u = g.uciOf(s); if (!u) break; g.moveUci(u); out.push(u); }
  return out;
}

// ------------------------------------------------------------ drill

/** Practise a line: the player makes their side's book moves, the app answers with the other side's. */
export class Drill implements Activity {
  readonly id = 'drill';
  private g = new ChessGame();
  private line: string[];
  private sans: string[];
  private ply = 0;
  private last: { from: Square; to: Square } | null = null;
  private mistakes = 0;
  private side: Color;
  private timer = 0;

  constructor(private ctx: LearnCtx, private o: Opening) {
    this.sans = o.line.split(' ');
    this.line = toUci(this.sans);
    this.side = o.side;
  }

  gestures = {
    canPick: (sq: string) => this.g.turn === this.side && this.ply < this.line.length && this.g.pieceAt(sq as Square)?.color === this.side,
    targets: (sq: string) => this.g.legalTargets(sq as Square),
    onMove: (f: string, to: string) => { void this.user(f as Square, to as Square); },
    onPickUp: (sq: string) => this.ctx.sound.lift(this.g.pieceAt(sq as Square)?.type ?? 'p'),
  };

  async start(): Promise<void> {
    this.g = new ChessGame(); this.ply = 0; this.last = null; this.mistakes = 0;
    this.ctx.panel.setTitle(this.o.name, t('op.drill'));
    this.ctx.panel.setExtra(null);
    this.ctx.enter(this, this.side);
    this.ctx.host.setArrows([]);
    await showGame(this.ctx.host, this.g, null);
    this.setSideButtons();
    this.prompt();
    this.maybeReply();
  }

  private setSideButtons(): void {
    this.ctx.panel.setActions([
      { label: t('pz.hint'), onClick: () => this.hint() },
      { label: `${t('white')} / ${t('black')}`, onClick: () => { this.side = this.side === 'w' ? 'b' : 'w'; void this.start(); } },
      { label: t('op.play'), onClick: () => this.playOut() },
    ]);
  }

  private prompt(): void {
    if (this.ply >= this.line.length) return;
    this.ctx.panel.setText(t('op.drillYour', { side: this.side === 'w' ? t('white') : t('black') }));
  }

  private maybeReply(): void {
    if (this.ply >= this.line.length) return this.finish();
    if (this.g.turn === this.side) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      const r = this.g.moveUci(this.line[this.ply]!);
      if (!r) return;
      this.ply++;
      this.last = { from: r.from, to: r.to };
      await this.ctx.host.animateMove({ ...r }, false);
      this.sound(r.captured != null);
      this.prompt();
      if (this.ply >= this.line.length) this.finish();
    }, 450);
  }

  private sound(cap: boolean): void {
    if (cap) this.ctx.sound.capture(this.ctx.host.pieceBody);
    this.ctx.sound.place({ piece: 'p', board: this.ctx.host.boardSound, body: this.ctx.host.pieceBody, surface: 'board', force: 0.8 });
  }

  private async user(from: Square, to: Square): Promise<void> {
    const want = this.line[this.ply]!;
    const r = this.g.move(from, to);
    if (!r) { await showGame(this.ctx.host, this.g, this.last); return; }
    if (r.uci !== want) {
      this.g.undo();
      this.mistakes++;
      this.ctx.haptic([20, 40, 20]);
      const san = this.sans[this.ply]!;
      this.ctx.panel.setText(t('op.drillWrong', { san: figurine(san) }), 'bad');
      this.ctx.host.setArrows([{ from: want.slice(0, 2), to: want.slice(2, 4), color: 'gold' }]);
      await showGame(this.ctx.host, this.g, this.last, true);
      return;
    }
    this.ply++;
    this.last = { from: r.from, to: r.to };
    this.ctx.host.setArrows([]);
    await this.ctx.host.animateMove({ ...r }, this.ctx.host.lastGestureWasDrag);
    this.sound(r.captured != null);
    this.ctx.panel.setText(t('op.drillGood'), 'good');
    this.maybeReply();
  }

  private hint(): void {
    const want = this.line[this.ply];
    if (!want || this.g.turn !== this.side) return;
    this.ctx.host.setArrows([{ from: want.slice(0, 2), to: want.slice(2, 4), color: 'green' }]);
  }

  private finish(): void {
    this.ctx.panel.setText(`${t('op.drillDone')}${this.mistakes ? ` (${this.mistakes} ✗)` : ' ✓'}`, 'good');
    this.ctx.panel.setActions([
      { label: t('op.play'), primary: true, onClick: () => this.playOut() },
      { label: t('pz.retry'), onClick: () => void this.start() },
      { label: t('op.explore'), onClick: () => void new Explorer(this.ctx).start(this.line.slice(0, this.ply), { title: this.o.name }) },
    ]);
  }

  private playOut(): void {
    this.ctx.startGame({ mode: 'ai', humanColor: this.side, level: 4, tc: 'none', manualClock: false }, this.line.slice(0, this.ply));
  }

  async resync(): Promise<void> { this.ctx.host.setOrientation(this.side); await showGame(this.ctx.host, this.g, this.last); }
  leave(): void { clearTimeout(this.timer); this.ctx.host.setArrows([]); }
}

// ------------------------------------------------------------ explorer

/** Free exploration: both sides' moves, the book name of every position, and continuations. */
export class Explorer implements Activity {
  readonly id = 'explore';
  private g = new ChessGame();
  private moves: string[] = [];
  private cursor = 0;
  private last: { from: Square; to: Square } | null = null;
  private side: Color = 'w';
  private req = 0;
  private title = t('op.explore');

  constructor(private ctx: LearnCtx) {}

  gestures = {
    canPick: (sq: string) => this.g.pieceAt(sq as Square)?.color === this.g.turn,
    targets: (sq: string) => this.g.legalTargets(sq as Square),
    onMove: (f: string, to: string) => { void this.play(f as Square, to as Square); },
    onPickUp: (sq: string) => this.ctx.sound.lift(this.g.pieceAt(sq as Square)?.type ?? 'p'),
  };

  async start(moves: string[], o: { title?: string; autoplay?: boolean } = {}): Promise<void> {
    this.title = o.title ?? t('op.explore');
    this.moves = moves.slice();
    this.cursor = o.autoplay ? 0 : moves.length;
    this.rebuild();
    this.ctx.panel.setTitle(this.title);
    this.ctx.enter(this, this.side);
    await showGame(this.ctx.host, this.g, this.last);
    this.renderNav();
    void this.update();
  }

  private rebuild(): void {
    this.g = new ChessGame();
    this.last = null;
    for (const m of this.moves.slice(0, this.cursor)) { const r = this.g.moveUci(m); if (r) this.last = { from: r.from, to: r.to }; }
  }

  private async goto(i: number, animate = true): Promise<void> {
    const prev = this.cursor;
    this.cursor = Math.max(0, Math.min(this.moves.length, i));
    if (this.cursor === prev + 1) {
      const r = this.g.moveUci(this.moves[prev]!);
      if (r) { this.last = { from: r.from, to: r.to }; await this.ctx.host.animateMove({ ...r }, false); this.ctx.host.setCheck(null); }
    } else { this.rebuild(); await showGame(this.ctx.host, this.g, this.last, animate); }
    this.ctx.host.setCheck(this.g.inCheck ? kingOf(this.g) : null);
    this.renderNav();
    void this.update();
  }

  private async play(from: Square, to: Square): Promise<void> {
    const r = this.g.move(from, to);
    if (!r) { await showGame(this.ctx.host, this.g, this.last); return; }
    // A new move cuts the line here.
    this.moves = [...this.moves.slice(0, this.cursor), r.uci];
    this.cursor++;
    this.last = { from: r.from, to: r.to };
    await this.ctx.host.animateMove({ ...r }, this.ctx.host.lastGestureWasDrag);
    if (r.captured) this.ctx.sound.capture(this.ctx.host.pieceBody);
    this.ctx.sound.place({ piece: r.piece, board: this.ctx.host.boardSound, body: this.ctx.host.pieceBody, surface: 'board', force: 0.8 });
    this.ctx.host.setCheck(this.g.inCheck ? kingOf(this.g) : null);
    this.renderNav();
    void this.update();
  }

  private renderNav(): void {
    this.ctx.panel.setActions([
      { label: '⏮', onClick: () => void this.goto(0) },
      { label: '◀', onClick: () => void this.goto(this.cursor - 1) },
      { label: '▶', primary: this.cursor < this.moves.length, onClick: () => void this.goto(this.cursor + 1) },
      { label: t('op.play'), onClick: () => this.ctx.startGame({ mode: 'ai', humanColor: this.g.turn, level: 4, tc: 'none', manualClock: false }, this.moves.slice(0, this.cursor)) },
      { label: t('an.title'), onClick: () => this.ctx.openAnalysis({ startFen: START_FEN, moves: this.moves, focusPly: this.cursor }) },
    ]);
  }

  private async update(): Promise<void> {
    const my = ++this.req;
    const b = await loadBook();
    if (my !== this.req) return;
    const g = this.g;
    const row = b?.byEpd.get(epdOf(g.fen));
    let name = this.cursor === 0 ? t('op.start') : '';
    if (!name) { const c = await classify(START_FEN, this.moves.slice(0, this.cursor)); name = c ? `${c.eco} · ${c.name}` : t('op.unknown'); }
    if (row) name = `${row[0]} · ${arabicOpeningName(row[1])}`;
    this.ctx.panel.setSub(name);
    const sans = this.movesText();
    this.ctx.panel.setText(sans || t('op.start'));
    // Continuations: named book lines that extend this position by one move.
    const cont = new Map<string, { san: string; names: string[] }>();
    if (b) {
      const prefix = this.moves.slice(0, this.cursor).join(' ');
      for (const r of b.rows) {
        const u = r[2];
        if (prefix ? !u.startsWith(`${prefix} `) : !u) continue;
        const next = (prefix ? u.slice(prefix.length + 1) : u).split(' ')[0];
        if (!next) continue;
        const e = cont.get(next) ?? { san: g.sanOf(next) ?? next, names: [] };
        if (e.names.length < 3) e.names.push(arabicOpeningName(r[1]));
        cont.set(next, e);
      }
    }
    const box = el('div', 'book');
    box.append(el('h4', '', t('op.book')));
    const list = el('div', 'book-list');
    for (const [uci, e] of [...cont.entries()].slice(0, 8)) {
      const btn = el('button', 'book-move'); btn.type = 'button';
      const san = el('b', '', figurine(e.san)); san.dir = 'ltr';
      btn.append(san, el('span', '', e.names[0] ?? ''));
      btn.onclick = () => void this.play(uci.slice(0, 2) as Square, uci.slice(2, 4) as Square);
      list.append(btn);
    }
    if (!cont.size) list.append(el('p', 'note', t('op.unknown')));
    box.append(list);
    const stats = el('div', 'book');
    stats.append(el('h4', '', t('op.stats')));
    const statsBody = el('div', 'stats-body', this.ctx.lichess.loggedIn ? t('loading') : t('op.statsOffline'));
    stats.append(statsBody);
    this.ctx.panel.setExtra([box, stats]);
    if (this.ctx.lichess.loggedIn) {
      const ex = await fetchExplorer(this.ctx.lichess, g.fen, 'lichess');
      if (my !== this.req) return;
      if (!ex) { statsBody.textContent = t('op.statsOffline'); return; }
      const total = ex.white + ex.draws + ex.black;
      statsBody.replaceChildren(...ex.moves.slice(0, 6).map((m) => {
        const n = m.white + m.draws + m.black;
        const row = el('button', 'stat-row'); row.type = 'button';
        const bar = el('span', 'wdl');
        for (const [v, c] of [[m.white, 'w'], [m.draws, 'd'], [m.black, 'b']] as const) { const s = el('i', c); s.style.flex = String(v || 0.0001); bar.append(s); }
        const san = el('b', '', figurine(m.san)); san.dir = 'ltr';
        row.append(san, el('span', 'pct', `${Math.round((n / Math.max(1, total)) * 100)}%`), bar);
        row.onclick = () => void this.play(m.uci.slice(0, 2) as Square, m.uci.slice(2, 4) as Square);
        return row;
      }));
    }
  }

  private movesText(): string {
    const g = new ChessGame();
    const out: string[] = [];
    this.moves.slice(0, this.cursor).forEach((m, i) => { const san = g.sanOf(m) ?? m; g.moveUci(m); out.push(`${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}${figurine(san)}`); });
    return out.join(' ');
  }

  async resync(): Promise<void> { this.ctx.host.setOrientation(this.side); await showGame(this.ctx.host, this.g, this.last); }
  leave(): void { this.req++; }
}

function kingOf(g: ChessGame): Square | null {
  for (const [sq, p] of g.pieces()) if (p.type === 'k' && p.color === g.turn) return sq;
  return null;
}
