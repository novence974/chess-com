/**
 * BoardHost: one board for the whole app, shown either as the instant 2D board or as the
 * 3D table. The 3D engine (Babylon, meshes, textures) is loaded only when the player asks
 * for it, and the switch never touches game state: the host only changes which view
 * draws the position the controller already owns.
 */
import { Board2D } from './board2d';
import type { Arrow, BoardSurface, CameraView, GestureHandlers, PieceCode, Side, Sq, SurfaceMove } from './types';
import type { ChessView } from '@arab-chess/render';

export type BoardMode = '2d' | '3d';

export interface Load3DOptions {
  canvas: HTMLCanvasElement;
  onProgress(pct: number, label: string): void;
  quality?: 'low' | 'medium' | 'high';
  venue?: string; board?: string; finish?: string;
  forceWebgl2?: boolean;
  /** Plain look without the cinematic extras (also the automatic second attempt). */
  plain?: boolean;
}

export class BoardHost {
  readonly b2: Board2D;
  v3: ChessView | null = null;
  mode: BoardMode = '2d';
  /** 3D state: idle (never asked), loading, ready, failed (graphics unavailable here). */
  state3d: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  error3d = '';
  private lastErr = '';
  backend3d = '';
  private loading3d: Promise<ChessView | null> | null = null;
  private handlers?: GestureHandlers;
  private hints = true;
  /** Home-screen showcase (slow orbit, no input). Kept here so a 3D view loaded or shown later obeys it. */
  private showcase = false;
  private arrows: Arrow[] = [];
  private premove: [Sq | null, Sq | null] = [null, null];
  /** Called after a switch so the controller can redraw its position on the new view. */
  onSwitch?: (mode: BoardMode) => void;
  onLand?: (e: { code: string; surface: 'board' | 'table'; force: number; topple?: boolean }) => void;

  constructor(wrap: HTMLElement) {
    this.b2 = new Board2D(wrap);
  }

  get surface(): BoardSurface { return this.mode === '3d' && this.v3 ? (this.v3 as unknown as BoardSurface) : this.b2; }
  get is3d(): boolean { return this.mode === '3d' && !!this.v3; }

  /** Load the 3D engine once (dynamic import: none of it is in the first download). */
  load3d(o: Load3DOptions): Promise<ChessView | null> {
    if (this.loading3d) return this.loading3d;
    this.state3d = 'loading';
    this.loading3d = (async () => {
      try {
        o.onProgress(3, 'engine');
        let R: typeof import('@arab-chess/render');
        try { R = await import('@arab-chess/render'); }
        catch (err) {
          // A page opened before a new release points at 3D files that no longer exist on the
          // server. Fetch the current page once (bypassing the service worker's copy) and retry.
          const key = 'arab-chess:chunk-reload';
          const last = Number(sessionStorage.getItem(key) ?? 0);
          if (Date.now() - last > 60000) {
            sessionStorage.setItem(key, String(Date.now()));
            try { for (const k of await caches.keys()) await caches.delete(k); const regs = await navigator.serviceWorker?.getRegistrations(); for (const r of regs ?? []) await r.unregister(); } catch { /* no cache API */ }
            location.reload();
            await new Promise(() => undefined);
          }
          this.lastErr = `import: ${(err as Error)?.message ?? err}`;
          throw err;
        }
        o.onProgress(10, 'engine');
        const labels: Record<string, string> = { hdri: 'hdri', pack: 'pack', venue: 'venue' };
        const start = async (backend: 'auto' | 'webgl2', canvas: HTMLCanvasElement, cinema = !o.plain) => {
          const v = new R.ChessView();
          await v.init({
            canvas,
            packUrl: new URL('packs/staunton-aswf', document.baseURI).href.replace(/\/$/, ''),
            hdrUrl: new URL('env/venice_sunset_1k.hdr', document.baseURI).href,
            meshoptDecoderUrl: new URL('vendor/meshopt_decoder.js', document.baseURI).href,
            backend, quality: o.quality, lite: R.isMobile() || o.quality === 'low' || o.quality === 'medium',
            venue: o.venue as never, board: o.board, finish: o.finish, cinema,
            onProgress(label, loaded, total) {
              const pct = label === 'pack' && total ? 15 + (loaded / total) * 70 : label === 'venue' ? 92 : label === 'pack' ? 40 : 12;
              o.onProgress(Math.min(97, pct), labels[label] ?? label);
            },
          });
          return v;
        };
        let v: ChessView;
        try {
          v = await start(o.forceWebgl2 ? 'webgl2' : 'auto', o.canvas);
        } catch (err) {
          // WebGPU can fail after reporting support: retry once on WebGL2 with a fresh canvas.
          console.warn('[arab-chess] 3D start failed, retrying on WebGL2 without cinematic extras', err);
          this.lastErr = (err as Error)?.message ?? String(err);
          const cur = document.getElementById(o.canvas.id) as HTMLCanvasElement | null ?? o.canvas;
          const fresh = cur.cloneNode(false) as HTMLCanvasElement;
          cur.replaceWith(fresh);
          v = await start('webgl2', fresh, false);
        }
        v.setActive(false);
        v.showHints = this.hints;
        v.onLand = (e) => this.onLand?.(e);
        if (this.handlers) v.bindGestures(this.handlers as never);
        v.setShowcase(this.showcase);
        this.v3 = v;
        this.backend3d = v.backend;
        this.state3d = 'ready';
        o.onProgress(100, 'done');
        return v;
      } catch (err) {
        console.error('[arab-chess] 3D unavailable', err);
        this.state3d = 'failed';
        this.error3d = `${(err as Error)?.message ?? String(err)}${this.lastErr ? ` | first: ${this.lastErr}` : ''}`.slice(0, 220);
        this.loading3d = null;
        return null;
      }
    })();
    return this.loading3d;
  }

  /** Switch views. The caller must have loaded 3D first for '3d'. */
  setMode(mode: BoardMode): void {
    if (mode === '3d' && !this.v3) return;
    if (mode === this.mode) { this.surface.setActive(true); return; }
    const old = this.surface;
    old.finishAnimations();
    old.clearSelection();
    old.setActive(false);
    this.mode = mode;
    const s = this.surface;
    s.setActive(true);
    if (this.v3) this.v3.setShowcase(this.showcase && mode === '3d');
    s.setArrows(this.arrows);
    s.setPremove(this.premove[0], this.premove[1]);
    document.body.classList.toggle('mode-3d', mode === '3d');
    document.body.classList.toggle('mode-2d', mode === '2d');
    this.onSwitch?.(mode);
  }

  // ------------------------------------------------------------ delegation

  set showHints(v: boolean) { this.hints = v; this.b2.showHints = v; if (this.v3) this.v3.showHints = v; }
  get showHints(): boolean { return this.hints; }
  get lastGestureWasDrag(): boolean { return this.surface.lastGestureWasDrag; }

  bindGestures(h: GestureHandlers): void {
    this.handlers = h;
    this.b2.bindGestures(h);
    this.v3?.bindGestures(h as never);
  }

  reset(): void { this.b2.reset(); this.v3?.reset(); }
  setPosition(p: Map<Sq, PieceCode>, animate = true): Promise<void> { return this.surface.setPosition(p, animate); }
  /** Bring both views to a position without animation (the hidden one stays in sync). */
  async syncAll(p: Map<Sq, PieceCode>): Promise<void> {
    await this.b2.setPosition(p, false);
    if (this.v3) await this.v3.setPosition(p as never, false);
  }
  animateMove(m: SurfaceMove, fromGesture: boolean): Promise<void> { return this.surface.animateMove(m, fromGesture); }
  markLastMove(from: Sq | null, to: Sq | null): void { this.surface.markLastMove(from, to); }
  setCheck(sq: Sq | null): void { this.surface.setCheck(sq); }
  setOrientation(side: Side, view?: CameraView): void { this.b2.setOrientation(side); this.v3?.setOrientation(side, view); }
  clearSelection(): void { this.surface.clearSelection(); }
  toppleKing(c: Side): Promise<void> { return this.surface.toppleKing(c); }
  focusSquare(sq: Sq): void { this.surface.focusSquare(sq); }
  notePosition(p: Map<string, string>): void { this.v3?.notePosition(p); }
  setPlayerNames(w: string, b: string): void { this.v3?.setPlayerNames(w, b); }
  setClockFace(f: { w: number | null; b: number | null; running: Side | null; flagged: Side | null }): void { if (this.is3d) this.v3!.setClockFace(f); }
  pressClock(side: Side): void { if (this.is3d) this.v3!.pressClock(side); }
  setArrows(a: Arrow[]): void { this.arrows = a; this.surface.setArrows(a); }
  setPremove(from: Sq | null, to: Sq | null): void { this.premove = [from, to]; this.surface.setPremove(from, to); }
  /**
   * The showcase flag is applied to the 3D view whether or not it is on screen: a view left
   * in showcase on the home screen and shown again mid-game would otherwise ignore every tap.
   */
  setShowcase(on: boolean): void {
    this.showcase = on;
    if (this.v3) this.v3.setShowcase(on && this.mode === '3d');
  }
  setCameraView(v: CameraView): void { if (this.is3d) this.v3!.setCameraView(v); }
  get pieceBody(): 'wood' | 'stone' | 'metal' | 'plastic' { return this.is3d ? this.v3!.pieceBody : 'wood'; }
  get boardSound(): 'wood' | 'stone' | 'vinyl' { return this.is3d ? this.v3!.boardSound : 'wood'; }
}
