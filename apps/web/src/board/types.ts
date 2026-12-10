import type { PieceCode } from './pieces2d';
export type { PieceCode };
export type Sq = string;
export type Side = 'w' | 'b';
export type CameraView = 'three-quarter' | 'top' | 'eye';

export interface SurfaceMove {
  from: Sq; to: Sq; color: Side;
  captureSquare?: Sq; castle?: { rookFrom: Sq; rookTo: Sq }; promotion?: string;
}

export interface Arrow { from: Sq; to: Sq; color?: 'green' | 'blue' | 'red' | 'gold' }

export interface GestureHandlers {
  canPick(sq: Sq): boolean;
  targets(sq: Sq): Sq[];
  onMove(from: Sq, to: Sq): void;
  onPickUp?(sq: Sq): void;
  onDrop?(speed: number): void;
  onClockTap?(): void;
  /** Premove (2D): may the player queue a move with this piece now? */
  canPremove?(sq: Sq): boolean;
  premoveTargets?(sq: Sq): Sq[];
  onPremove?(from: Sq, to: Sq): void;
  onPremoveCancel?(): void;
}

/** A board the game can be shown and played on: the 2D board or the 3D table. Pure view. */
export interface BoardSurface {
  readonly kind: '2d' | '3d';
  showHints: boolean;
  lastGestureWasDrag: boolean;
  bindGestures(h: GestureHandlers): void;
  setActive(on: boolean): void;
  /** Complete every running animation at once (mode switch). */
  finishAnimations(): void;
  reset(): void;
  setPosition(p: Map<Sq, PieceCode>, animate?: boolean): Promise<void>;
  animateMove(m: SurfaceMove, fromGesture: boolean): Promise<void>;
  markLastMove(from: Sq | null, to: Sq | null): void;
  setCheck(kingSq: Sq | null): void;
  setOrientation(side: Side, view?: CameraView): void;
  clearSelection(): void;
  toppleKing(color: Side): Promise<void>;
  focusSquare(sq: Sq): void;
  notePosition(p: Map<string, string>): void;
  setPlayerNames(w: string, b: string): void;
  setClockFace(f: { w: number | null; b: number | null; running: Side | null; flagged: Side | null }): void;
  pressClock(side: Side): void;
  setArrows(a: Arrow[]): void;
  setPremove(from: Sq | null, to: Sq | null): void;
}
