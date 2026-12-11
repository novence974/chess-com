/**
 * One post-game analysis, wherever it runs. The game server's queue hands each finished game to
 * an `AnalysisRunner`:
 *   - `localRunner`: Stockfish as a child process of this server (one machine does everything);
 *   - `remoteRunner`: the analysis service (analysis-worker.ts), for example on Cloud Run, which
 *     starts on demand, analyses, and scales back to zero.
 * Both produce the same report and the same record of what the analysis cost.
 */
import { analyseGame, type Evaluator, type GameReport, type ReportInput } from '@arab-chess/analysis';

/** What an analysis actually cost: stored with it, next to the engine build and the settings. */
export interface AnalysisBudget { positions: number; depthMin: number | null; depthAvg: number | null; elapsedMs: number }
export interface AnalysisResult { report: GameReport; budget: AnalysisBudget }
export type EngineInfo = { name: string; version: string };

export interface AnalysisRunner {
  /** The engine that analyses (shown on /health); null until known. */
  readonly engine: EngineInfo | null;
  run(input: ReportInput, shouldStop: () => boolean): Promise<AnalysisResult>;
}

/** Analyse with an evaluator in this process, metering positions, depth and time. */
export async function runAnalysis(input: ReportInput, base: Evaluator, shouldStop: () => boolean = () => false, now: () => number = Date.now): Promise<AnalysisResult> {
  const started = now();
  const depths: number[] = [];
  const metered: Evaluator = {
    get engine() { return base.engine; },
    settings: base.settings,
    async evaluate(fen) { const e = await base.evaluate(fen); depths.push(e.depth ?? 0); return e; },
  };
  const report = await analyseGame(input, metered, { shouldStop });
  const reached = depths.filter((d) => d > 0);
  return {
    report,
    budget: {
      positions: depths.length,
      depthMin: reached.length ? Math.min(...reached) : null,
      depthAvg: reached.length ? Math.round((reached.reduce((a, b) => a + b, 0) / reached.length) * 10) / 10 : null,
      elapsedMs: now() - started,
    },
  };
}

export function localRunner(evaluator: Evaluator, now?: () => number): AnalysisRunner {
  return {
    get engine() { return evaluator.engine; },
    run: (input, shouldStop) => runAnalysis(input, evaluator, shouldStop, now),
  };
}

export interface RemoteRunnerOptions {
  /** Base URL of the analysis service, e.g. https://arab-chess-analysis-xxxx.a.run.app */
  url: string;
  /** Shared secret, sent as a bearer token. */
  token: string;
  /** Give up on one request after this long (cold start + analysis). Default 6 minutes. */
  timeoutMs?: number;
  /** Tries when the service is busy or starting (429/502/503/504) or unreachable. Default 4. */
  attempts?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class RemoteAnalysisError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** Analyse on the analysis service over HTTPS. */
export function remoteRunner(o: RemoteRunnerOptions): AnalysisRunner & { refresh(): Promise<void> } {
  const base = o.url.replace(/\/+$/, '');
  const f = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let engine: EngineInfo | null = null;
  return {
    get engine() { return engine; },
    /** Ask the service which engine it runs (wakes it if it is scaled to zero). */
    async refresh() {
      try {
        const r = await f(`${base}/health`, { signal: AbortSignal.timeout(60_000) });
        const j = await r.json() as { engine?: EngineInfo };
        if (j.engine?.name) engine = { name: j.engine.name, version: j.engine.version };
      } catch { /* stays unknown until the first analysis */ }
    },
    async run(input, shouldStop) {
      const attempts = o.attempts ?? 4;
      let last: Error = new Error('analysis service not reached');
      for (let i = 0; i < attempts && !shouldStop(); i++) {
        if (i) await sleep(Math.min(60_000, 5_000 * 2 ** (i - 1)));
        let r: Response;
        try {
          r = await f(`${base}/analyse`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${o.token}` },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(o.timeoutMs ?? 360_000),
          });
        } catch (e) { last = e as Error; continue; }
        if (r.ok) {
          const res = await r.json() as AnalysisResult;
          engine = res.report.meta.engine;
          return res;
        }
        last = new RemoteAnalysisError(r.status, `analysis service answered ${r.status}`);
        if (![429, 502, 503, 504].includes(r.status)) break; // a bad request or a wrong token does not improve with retries
      }
      throw last;
    },
  };
}
