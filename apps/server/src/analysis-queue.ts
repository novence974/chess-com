/**
 * Post-game analysis on the server (priority 2, stage D): finished games wait in a queue and a
 * worker analyses them with @arab-chess/analysis through an `Evaluator` (Stockfish 19 in
 * production, any UCI engine in principle). Reports are derived data: stored apart from the
 * game, with the analyzer version and the engine build that produced them.
 *
 * Analysis never runs during a game (fair play): only games that are over are queued.
 */
import { ANALYZER_VERSION, analyseGame, type Evaluator } from '@arab-chess/analysis';
import type { Store, StoredGame } from './store.ts';

export interface AnalysisQueueOptions {
  store: Store;
  evaluator: Evaluator;
  /** Most games waiting at once; older games beyond it are dropped (they can be re-queued). */
  maxQueued?: number;
  now?: () => number;
  log?: (msg: string) => void;
}

export type AnalysisStatus = 'queued' | 'running' | null;

/** What an analysis actually cost: stored with it, next to the engine build and the settings. */
export interface AnalysisBudget { positions: number; depthMin: number | null; depthAvg: number | null; elapsedMs: number }

/** Thinking time per ply from the server's move stamps. */
export function spentFromStamps(g: Pick<StoredGame, 'startedAt' | 'stamps'>): number[] {
  return g.stamps.map((s, i) => Math.max(0, s.at - (i ? g.stamps[i - 1]!.at : g.startedAt)));
}

export class AnalysisQueue {
  private queue: string[] = [];
  private running: string | null = null;
  private stopped = false;
  private idleWaiters: (() => void)[] = [];
  private readonly now: () => number;

  private readonly o: AnalysisQueueOptions;
  constructor(o: AnalysisQueueOptions) {
    this.o = o;
    this.now = o.now ?? (() => Date.now());
  }

  get engine() { return this.o.evaluator.engine; }

  enqueue(gameId: string): void {
    if (this.stopped || this.running === gameId || this.queue.includes(gameId)) return;
    this.queue.push(gameId);
    const max = this.o.maxQueued ?? 500;
    if (this.queue.length > max) this.queue.splice(0, this.queue.length - max);
    void this.pump();
  }

  status(gameId: string): AnalysisStatus {
    return this.running === gameId ? 'running' : this.queue.includes(gameId) ? 'queued' : null;
  }

  get size() { return this.queue.length + (this.running ? 1 : 0); }

  /** Queue recent finished games that have no analysis by the current analyzer (after a restart). */
  async backfill(limit = 50): Promise<void> {
    for (const id of await this.o.store.unanalysedGames(ANALYZER_VERSION, limit)) this.enqueue(id);
  }

  /** Resolves when nothing is queued or running (tests, shutdown). */
  idle(): Promise<void> {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  stop(): void { this.stopped = true; this.queue = []; }

  private async pump(): Promise<void> {
    if (this.running) return;
    while (!this.stopped && this.queue.length) {
      const id = this.queue.shift()!;
      this.running = id;
      try { await this.analyse(id); } catch (e) { this.o.log?.(`analysis of ${id} failed: ${(e as Error).message}`); }
      this.running = null;
    }
    const w = this.idleWaiters; this.idleWaiters = [];
    for (const r of w) r();
  }

  private async analyse(id: string): Promise<void> {
    const g = await this.o.store.getGame(id);
    if (!g || !g.moves.length) return;
    const started = this.now();
    // Record the budget actually spent: positions searched, depth reached, time taken.
    const depths: number[] = [];
    const base = this.o.evaluator;
    const metered: Evaluator = {
      get engine() { return base.engine; },
      settings: base.settings,
      async evaluate(fen) { const e = await base.evaluate(fen); if (e.depth != null) depths.push(e.depth); else depths.push(0); return e; },
    };
    const report = await analyseGame({ gameId: g.id, startFen: g.startFen, moves: g.moves, spentMs: spentFromStamps(g) }, metered, { shouldStop: () => this.stopped });
    if (this.stopped) return;
    const reached = depths.filter((d) => d > 0);
    const budget: AnalysisBudget = {
      positions: depths.length,
      depthMin: reached.length ? Math.min(...reached) : null,
      depthAvg: reached.length ? Math.round((reached.reduce((a, b) => a + b, 0) / reached.length) * 10) / 10 : null,
      elapsedMs: this.now() - started,
    };
    await this.o.store.saveAnalysis({
      gameId: g.id, analyzerVersion: report.meta.analyzer, engine: report.meta.engine,
      settings: { ...report.meta.settings, budget }, report, at: this.now(),
    });
    this.o.log?.(`analysed ${id} (${g.moves.length} plies) in ${this.now() - started} ms with ${report.meta.engine.name} ${report.meta.engine.version}`);
  }
}
