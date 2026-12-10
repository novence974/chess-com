import type { ChessGame, Color } from '@arab-chess/chess-core';
import type { ChessEngine } from '@arab-chess/engine';
import type { GameSetup } from '@arab-chess/game-controller';
import type { BoardHost } from '../board/host';
import type { GestureHandlers, PieceCode, Sq } from '../board/types';
import type { Sound } from '../sound';
import type { LichessClient } from '../online/lichess';

/** A board activity other than a played game: puzzle, drill, explorer, analysis. */
export interface Activity {
  readonly id: string;
  gestures: GestureHandlers;
  /** Redraw everything on the (possibly new) board view. */
  resync(): Promise<void>;
  leave(): void;
}

export interface PanelAction { label: string; primary?: boolean; disabled?: boolean; onClick(): void; id?: string }

/** The activity chrome: header with a title and a bottom (or side, on desktop) panel. */
export class LearnPanel {
  private title = document.getElementById('learnTitle')!;
  private sub = document.getElementById('learnSub')!;
  private text = document.getElementById('learnText')!;
  private actions = document.getElementById('learnActions')!;
  private extra = document.getElementById('learnExtra')!;
  private evalWrap = document.getElementById('evalBar')!;
  private evalFill = document.getElementById('evalFill')!;
  private evalLabel = document.getElementById('evalLabel')!;

  setTitle(t: string, sub = ''): void { this.title.textContent = t; this.sub.textContent = sub; }
  setSub(sub: string): void { this.sub.textContent = sub; }
  setText(t: string | Node | Node[], tone: '' | 'good' | 'bad' = ''): void {
    if (typeof t === 'string') this.text.textContent = t; else this.text.replaceChildren(...(Array.isArray(t) ? t : [t]));
    this.text.className = `learn-text ${tone}`;
  }
  setActions(list: PanelAction[]): void {
    this.actions.replaceChildren(...list.map((a) => {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = a.label; if (a.primary) b.className = 'primary'; b.disabled = !!a.disabled;
      if (a.id) b.id = a.id;
      b.onclick = () => a.onClick();
      return b;
    }));
  }
  setExtra(nodes: Node[] | null): void { this.extra.replaceChildren(...(nodes ?? [])); this.extra.hidden = !nodes || nodes.length === 0; }
  /** White's winning share 0..1, or null to hide the bar. */
  setEval(share: number | null, label = '', flipped = false): void {
    this.evalWrap.hidden = share == null;
    if (share == null) return;
    this.evalWrap.classList.toggle('flipped', flipped);
    this.evalFill.style.height = `${Math.round(Math.max(0.02, Math.min(0.98, share)) * 1000) / 10}%`;
    this.evalLabel.textContent = label;
  }
}

export interface LearnCtx {
  host: BoardHost;
  sound: Sound;
  panel: LearnPanel;
  lichess: LichessClient;
  toast(text: string, ms?: number): void;
  haptic(p: number | number[]): void;
  engine(): Promise<ChessEngine | null>;
  /** Show the activity chrome and make `a` receive the board gestures. */
  enter(a: Activity, side: Color): void;
  exit(): void;
  startGame(setup: GameSetup, moves?: string[]): void;
  openAnalysis(o: { startFen: string; moves: string[]; names?: { w: string; b: string }; orientation?: Color; focusPly?: number }): void;
  openSheet(id: string): void;
  closeSheets(): void;
  store: { get<T>(k: string, d: T): T; set(k: string, v: unknown): void };
  isMobile: boolean;
}

export function piecesOf(g: ChessGame): Map<Sq, PieceCode> {
  const m = new Map<Sq, PieceCode>();
  for (const [sq, p] of g.pieces()) m.set(sq, `${p.color}${p.type}` as PieceCode);
  return m;
}

export function kingSq(g: ChessGame, c: Color): Sq | null {
  for (const [sq, p] of g.pieces()) if (p.type === 'k' && p.color === c) return sq;
  return null;
}

/** Show a ChessGame position with last move and check on the board. */
export async function showGame(host: BoardHost, g: ChessGame, last: { from: Sq; to: Sq } | null, animate = false): Promise<void> {
  await host.setPosition(piecesOf(g), animate);
  host.markLastMove(last?.from ?? null, last?.to ?? null);
  host.setCheck(g.inCheck ? kingSq(g, g.turn) : null);
  host.notePosition(piecesOf(g));
}

export const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
export const figurine = (san: string) => san.replace(/[KQRBN]/g, (c) => FIG[c] ?? c);
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
