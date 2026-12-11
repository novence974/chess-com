/**
 * The competitive 2D board. Plain DOM: one element per piece, moved with GPU transforms,
 * so a tap or a drag answers on the next frame. Animations never block input: a move
 * resolves at once and the piece slides on its own.
 *
 * Gestures: tap-to-move, drag-and-drop, premoves, and on desktop right-drag arrows and
 * right-click square highlights (left click clears them).
 */
import { pieceUrl, type PieceCode, type PieceSetId } from './pieces2d.ts';
import { boardArtUrl, theme2dById } from './themes2d.ts';
import type { Arrow, BoardSurface, GestureHandlers, Side, Sq, SurfaceMove } from './types';

export { THEMES_2D, theme2dById, type Theme2D } from './themes2d.ts';

const FILES = 'abcdefgh';
const ANIM_MS = 140;

interface PieceEl { el: HTMLDivElement; img: HTMLImageElement; code: PieceCode; sq: Sq }

export class Board2D implements BoardSurface {
  readonly kind = '2d' as const;
  showHints = true;
  lastGestureWasDrag = false;
  /** Animate moves at all (user preference). */
  animations = true;
  readonly root: HTMLDivElement;
  /** The 8×8 playing area inside the theme's frame: all geometry is measured on it. */
  private field: HTMLDivElement;
  private pieceSet: PieceSetId = 'classic';
  private themeId = '';
  private squaresEl: HTMLDivElement;
  private marks: HTMLDivElement;
  private piecesEl: HTMLDivElement;
  private svg: SVGSVGElement;
  private coords: HTMLDivElement;
  private pieces = new Map<Sq, PieceEl>();
  private orient: Side = 'w';
  private h?: GestureHandlers;
  private selected: { sq: Sq; targets: Sq[]; premove: boolean } | null = null;
  private drag: { p: PieceEl; from: Sq; x0: number; y0: number; moved: boolean; pid: number; premove: boolean; targets: Sq[] } | null = null;
  private lastMove: [Sq, Sq] | null = null;
  private check: Sq | null = null;
  private premove: [Sq, Sq] | null = null;
  private userArrows: Arrow[] = [];
  private userMarks = new Set<Sq>();
  private engineArrows: Arrow[] = [];
  private rightDown: { sq: Sq } | null = null;
  private hover: Sq | null = null;
  private timers = new Set<number>();

  constructor(parent: HTMLElement) {
    const root = (this.root = document.createElement('div'));
    root.className = 'b2';
    root.setAttribute('role', 'grid');
    root.setAttribute('aria-label', 'رقعة الشطرنج');
    root.dir = 'ltr';
    this.squaresEl = div('b2-squares');
    this.coords = div('b2-coords');
    this.marks = div('b2-marks');
    this.piecesEl = div('b2-pieces');
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'b2-arrows');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.innerHTML = `<defs>${(['green', 'blue', 'red', 'gold'] as const).map((c) => `<marker id="ah-${c}" orient="auto" markerUnits="strokeWidth" markerWidth="3.6" markerHeight="3.4" refX="1.2" refY="1.7"><path d="M0,0 L3.6,1.7 L0,3.4 L0.9,1.7 Z" fill="${ARROW[c]}"/></marker>`).join('')}</defs>`;
    this.field = div('b2-field');
    this.field.append(this.squaresEl, this.coords, this.marks, this.piecesEl, this.svg);
    root.append(this.field);
    parent.append(root);
    this.setTheme('green');
    this.drawCoords();
    root.addEventListener('pointerdown', (e) => this.onDown(e));
    root.addEventListener('pointermove', (e) => this.onMoveEv(e));
    root.addEventListener('pointerup', (e) => this.onUp(e));
    root.addEventListener('pointercancel', () => this.cancelDrag());
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setTheme(id: string): void {
    const t = theme2dById(id);
    if (t.id === this.themeId) return;
    this.themeId = t.id;
    const s = this.root.style;
    s.setProperty('--b2-light', t.light); s.setProperty('--b2-dark', t.dark);
    s.setProperty('--b2-cl', t.coordLight); s.setProperty('--b2-cd', t.coordDark);
    s.setProperty('--b2-select', t.select); s.setProperty('--b2-last', t.last); s.setProperty('--b2-frame', t.frame);
    s.setProperty('--b2-last-ring', t.lastRing ?? 'transparent');
    s.setProperty('--b2-hint', t.hint); s.setProperty('--b2-hint-ring', t.hintRing ?? 'transparent');
    s.setProperty('--b2-pad', `${t.pad / 10}%`);
    s.setProperty('--b2-radius', `${t.radius ?? 6}px`);
    const art = boardArtUrl(t);
    s.backgroundImage = art ?? '';
    this.root.dataset.theme = t.id;
    this.root.classList.toggle('framed', t.pad > 0);
    this.root.classList.toggle('art', !!art);
    if (t.pieces !== this.pieceSet) {
      this.pieceSet = t.pieces;
      for (const p of this.pieces.values()) p.img.src = pieceUrl(p.code, this.pieceSet);
    }
  }

  get theme(): string { return this.themeId; }

  setCoordinates(on: boolean): void { this.coords.hidden = !on; }

  // ------------------------------------------------------------ geometry

  private xy(sq: Sq): [number, number] {
    const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    return this.orient === 'w' ? [f, 7 - r] : [7 - f, r];
  }
  private sqAt(clientX: number, clientY: number): Sq | null {
    const b = this.field.getBoundingClientRect();
    const x = Math.floor(((clientX - b.left) / b.width) * 8), y = Math.floor(((clientY - b.top) / b.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = this.orient === 'w' ? x : 7 - x, r = this.orient === 'w' ? 7 - y : y;
    return `${FILES[f]}${r + 1}`;
  }
  private place(el: HTMLElement, sq: Sq): void {
    const [x, y] = this.xy(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  // ------------------------------------------------------------ surface API

  bindGestures(h: GestureHandlers): void { this.h = h; }

  setActive(on: boolean): void { this.root.hidden = !on; }

  finishAnimations(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const p of this.pieces.values()) { p.el.classList.remove('anim'); this.place(p.el, p.sq); }
    for (const el of this.piecesEl.querySelectorAll('.fading')) el.remove();
  }

  reset(): void {
    this.lastMove = null; this.check = null; this.premove = null; this.userArrows = []; this.userMarks.clear(); this.engineArrows = [];
    this.clearSelection();
  }

  private makePiece(code: PieceCode, sq: Sq): PieceEl {
    const el = document.createElement('div');
    el.className = 'b2-piece';
    const img = document.createElement('img');
    img.src = pieceUrl(code, this.pieceSet); img.alt = ''; img.draggable = false;
    el.append(img);
    this.place(el, sq);
    this.piecesEl.append(el);
    return { el, img, code, sq };
  }

  private animate(p: PieceEl, to: Sq, animate: boolean): void {
    p.sq = to;
    if (!animate || !this.animations) { p.el.classList.remove('anim'); this.place(p.el, to); return; }
    p.el.classList.add('anim');
    // Next frame so the transition starts from where the piece is now.
    this.place(p.el, to);
    const t = window.setTimeout(() => { p.el.classList.remove('anim'); this.timers.delete(t); }, ANIM_MS + 40);
    this.timers.add(t);
  }

  async setPosition(target: Map<Sq, PieceCode>, animate = true): Promise<void> {
    this.cancelDrag();
    this.clearSelection();
    const next = new Map<Sq, PieceEl>();
    const spare: PieceEl[] = [];
    for (const [sq, p] of this.pieces) { if (target.get(sq) === p.code) next.set(sq, p); else spare.push(p); }
    for (const [sq, code] of target) {
      if (next.has(sq)) continue;
      // Reuse the nearest piece of the same kind so it slides instead of popping.
      let best = -1, bestD = Infinity;
      spare.forEach((p, i) => {
        if (p.code !== code) return;
        const [ax, ay] = this.xy(p.sq), [bx, by] = this.xy(sq);
        const d = Math.abs(ax - bx) + Math.abs(ay - by);
        if (d < bestD) { bestD = d; best = i; }
      });
      if (best >= 0) { const p = spare.splice(best, 1)[0]!; this.animate(p, sq, animate); next.set(sq, p); }
      else next.set(sq, this.makePiece(code, sq));
    }
    for (const p of spare) p.el.remove();
    for (const p of next.values()) p.img.classList.remove('fallen');
    this.pieces = next;
    this.lastMove = null;
    this.renderMarks();
  }

  async animateMove(m: SurfaceMove, fromGesture: boolean): Promise<void> {
    const p = this.pieces.get(m.from);
    if (!p) return;
    if (m.captureSquare) {
      const v = this.pieces.get(m.captureSquare);
      if (v && v !== p) {
        this.pieces.delete(m.captureSquare);
        if (fromGesture || !this.animations) v.el.remove();
        else { v.el.classList.add('fading'); const t = window.setTimeout(() => { v.el.remove(); this.timers.delete(t); }, ANIM_MS); this.timers.add(t); }
      }
    }
    this.pieces.delete(m.from);
    this.pieces.set(m.to, p);
    this.animate(p, m.to, !fromGesture);
    if (m.castle) {
      const r = this.pieces.get(m.castle.rookFrom);
      if (r) { this.pieces.delete(m.castle.rookFrom); this.pieces.set(m.castle.rookTo, r); this.animate(r, m.castle.rookTo, true); }
    }
    if (m.promotion) {
      const code = `${m.color}${m.promotion}` as PieceCode;
      p.code = code; p.img.src = pieceUrl(code, this.pieceSet);
    }
    this.lastMove = [m.from, m.to];
    this.renderMarks();
    // Zero animation lock: the move is done for the game the moment it is shown.
  }

  markLastMove(from: Sq | null, to: Sq | null): void { this.lastMove = from && to ? [from, to] : null; this.renderMarks(); }
  setCheck(sq: Sq | null): void { this.check = sq; this.renderMarks(); }

  setOrientation(side: Side): void {
    if (this.orient === side) return;
    this.orient = side;
    for (const p of this.pieces.values()) this.place(p.el, p.sq);
    this.drawCoords();
    this.renderMarks();
  }
  get orientation(): Side { return this.orient; }

  clearSelection(): void { this.selected = null; this.renderMarks(); }

  async toppleKing(color: Side): Promise<void> {
    for (const p of this.pieces.values()) if (p.code === `${color}k`) p.img.classList.add('fallen');
    await sleep(this.animations ? 450 : 0);
  }
  focusSquare(): void { /* 3D only */ }
  notePosition(): void { /* 3D only */ }
  setPlayerNames(): void { /* names live in the plates */ }
  setClockFace(): void { /* the plates show the clock */ }
  pressClock(): void { /* 3D only */ }

  setArrows(a: Arrow[]): void { this.engineArrows = a; this.renderArrows(); }
  setPremove(from: Sq | null, to: Sq | null): void { this.premove = from && to ? [from, to] : null; this.renderMarks(); }

  /** Clear the player's own arrows and highlights. */
  clearDrawings(): void { if (this.userArrows.length || this.userMarks.size) { this.userArrows = []; this.userMarks.clear(); this.renderMarks(); } }

  // ------------------------------------------------------------ marks

  private renderMarks(): void {
    const out: HTMLElement[] = [];
    const add = (sq: Sq, cls: string) => { const d = div(`b2-mark ${cls}`); this.place(d, sq); out.push(d); };
    if (this.lastMove) { add(this.lastMove[0], 'last'); add(this.lastMove[1], 'last'); }
    for (const sq of this.userMarks) add(sq, 'user');
    if (this.premove) { add(this.premove[0], 'pre'); add(this.premove[1], 'pre'); }
    if (this.selected) add(this.selected.sq, 'sel');
    // Check above the selection, so a selected king in check still shows it on every theme.
    if (this.check) add(this.check, 'check');
    if (this.selected) {
      if (this.showHints || this.selected.premove) for (const t of this.selected.targets) add(t, this.pieces.has(t) ? 'cap' : 'dot');
    }
    if (this.hover && this.drag?.moved) add(this.hover, 'hover');
    this.marks.replaceChildren(...out);
    this.renderArrows();
  }

  private renderArrows(): void {
    const defs = this.svg.querySelector('defs')!;
    const parts: SVGElement[] = [];
    const all = [...this.engineArrows, ...this.userArrows];
    for (const a of all) {
      const [x1, y1] = this.xy(a.from), [x2, y2] = this.xy(a.to);
      const color = a.color ?? 'green';
      if (a.from === a.to) continue;
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      const ex = x2 + 0.5 - (dx / len) * 0.38, ey = y2 + 0.5 - (dy / len) * 0.38;
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      l.setAttribute('x1', String(x1 + 0.5)); l.setAttribute('y1', String(y1 + 0.5));
      l.setAttribute('x2', String(ex)); l.setAttribute('y2', String(ey));
      l.setAttribute('stroke', ARROW[color]); l.setAttribute('stroke-width', '0.1'); l.setAttribute('stroke-linecap', 'round');
      l.setAttribute('marker-end', `url(#ah-${color})`); l.setAttribute('opacity', '0.72');
      parts.push(l);
    }
    this.svg.replaceChildren(defs, ...parts);
  }

  private drawCoords(): void {
    const out: HTMLElement[] = [];
    for (let i = 0; i < 8; i++) {
      // Ranks down the left edge, files along the bottom, coloured against their square.
      const rank = this.orient === 'w' ? 8 - i : i + 1;
      const r = div(`b2-coord rank ${i % 2 === 0 ? 'on-light' : 'on-dark'}`); r.textContent = String(rank); r.style.top = `${i * 12.5}%`; out.push(r);
      const file = this.orient === 'w' ? FILES[i]! : FILES[7 - i]!;
      const f = div(`b2-coord file ${i % 2 === 0 ? 'on-dark' : 'on-light'}`); f.textContent = file; f.style.left = `${i * 12.5}%`; out.push(f);
    }
    this.coords.replaceChildren(...out);
  }

  // ------------------------------------------------------------ gestures

  private onDown(e: PointerEvent): void {
    const sq = this.sqAt(e.clientX, e.clientY);
    if (!sq) return;
    if (e.button === 2) { this.rightDown = { sq }; return; }
    if (e.button !== 0) return;
    this.clearDrawings();
    const h = this.h;
    if (!h) return;
    // Second tap: a target of the selected piece.
    if (this.selected && sq !== this.selected.sq && this.selected.targets.includes(sq)) {
      const { sq: from, premove } = this.selected;
      this.selected = null;
      if (premove) { h.onPremove?.(from, sq); this.renderMarks(); return; }
      this.lastGestureWasDrag = false;
      h.onMove(from, sq);
      return;
    }
    const p = this.pieces.get(sq);
    let premove = false;
    let ok = !!p && h.canPick(sq);
    if (!ok && p && h.canPremove?.(sq)) { ok = true; premove = true; }
    if (!ok) {
      if (this.premove) h.onPremoveCancel?.();
      this.clearSelection();
      return;
    }
    if (this.selected?.sq === sq) {
      // Tapping the selected piece again starts a drag but will deselect on release without movement.
    }
    const targets = premove ? (h.premoveTargets?.(sq) ?? []) : h.targets(sq);
    const reselect = this.selected?.sq === sq;
    this.selected = { sq, targets, premove };
    this.drag = { p: p!, from: sq, x0: e.clientX, y0: e.clientY, moved: false, pid: e.pointerId, premove, targets };
    (this.drag as { reselect?: boolean } & typeof this.drag).reselect = reselect;
    this.root.setPointerCapture(e.pointerId);
    if (!premove) h.onPickUp?.(sq);
    this.renderMarks();
  }

  private onMoveEv(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pid) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
    if (!d.moved) { d.moved = true; d.p.el.classList.add('dragging'); d.p.el.classList.remove('anim'); }
    const b = this.field.getBoundingClientRect();
    const s = b.width / 8;
    // Lift the piece above the finger on touch screens so it stays visible.
    const lift = e.pointerType === 'touch' ? s * 0.55 : 0;
    const x = e.clientX - b.left - s / 2, y = e.clientY - b.top - s / 2 - lift;
    d.p.el.style.transform = `translate(${x}px, ${y}px)${e.pointerType === 'touch' ? ' scale(1.25)' : ''}`;
    const over = this.sqAt(e.clientX, e.clientY - lift);
    if (over !== this.hover) { this.hover = over && d.targets.includes(over) ? over : null; this.renderMarks(); }
  }

  private onUp(e: PointerEvent): void {
    if (e.button === 2 && this.rightDown) {
      const to = this.sqAt(e.clientX, e.clientY);
      const from = this.rightDown.sq;
      this.rightDown = null;
      if (!to) return;
      const color: Arrow['color'] = e.shiftKey ? 'red' : e.altKey ? 'blue' : e.ctrlKey ? 'gold' : 'green';
      if (to === from) { if (this.userMarks.has(to)) this.userMarks.delete(to); else this.userMarks.add(to); }
      else {
        const i = this.userArrows.findIndex((a) => a.from === from && a.to === to);
        if (i >= 0) this.userArrows.splice(i, 1); else this.userArrows.push({ from, to, color });
      }
      this.renderMarks();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pid) return;
    this.drag = null;
    this.hover = null;
    d.p.el.classList.remove('dragging');
    const lift = e.pointerType === 'touch' ? this.field.getBoundingClientRect().width / 8 * 0.55 : 0;
    const to = d.moved ? this.sqAt(e.clientX, e.clientY - lift) : null;
    if (!d.moved) {
      this.place(d.p.el, d.from);
      if ((d as { reselect?: boolean }).reselect) this.clearSelection();
      return;
    }
    if (to && to !== d.from && d.targets.includes(to)) {
      this.selected = null;
      if (d.premove) { this.place(d.p.el, d.from); this.h?.onPremove?.(d.from, to); this.renderMarks(); return; }
      this.place(d.p.el, to); // dropped: stays where the hand put it
      this.lastGestureWasDrag = true;
      this.h?.onDrop?.(1);
      this.h?.onMove(d.from, to);
      return;
    }
    this.place(d.p.el, d.from);
    if (to !== d.from) this.clearSelection(); else this.renderMarks();
  }

  private cancelDrag(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null; this.hover = null;
    d.p.el.classList.remove('dragging');
    this.place(d.p.el, d.from);
  }
}

const ARROW = { green: '#15781b', blue: '#1f5fbf', red: '#c3261c', gold: '#d9a521' } as const;

function div(cls: string): HTMLDivElement { const d = document.createElement('div'); d.className = cls; return d; }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
