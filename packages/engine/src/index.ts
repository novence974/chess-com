/**
 * @arab-chess/engine
 * Every chess engine sits behind `ChessEngine`. The rest of the app never
 * talks to Stockfish directly, so the engine can be swapped (server-side
 * Stockfish, an MIT/BSD engine, ...) without touching other code.
 */
export interface SearchOptions {
  /** Hard limit in ms. */
  movetimeMs?: number;
  depth?: number;
  /** 0..20, Stockfish "Skill Level". */
  skill?: number;
  /** Report this many best lines (MultiPV). Default 1. */
  multiPv?: number;
  /** Play at a calibrated Elo (Stockfish UCI_LimitStrength, about 1320..3190). */
  elo?: number;
}

export interface SearchInfo { depth: number; multipv: number; scoreCp?: number; mate?: number; pv: string[]; nps?: number }
export interface SearchResult {
  bestMove: string; ponder?: string; info?: SearchInfo;
  /** Deepest info for each MultiPV line, best first. */
  lines: SearchInfo[];
  elapsedMs: number;
}

export interface ChessEngine {
  readonly name: string;
  init(): Promise<void>;
  /** Search the position (FEN). Cancels any running search. */
  search(fen: string, opts: SearchOptions, onInfo?: (i: SearchInfo) => void): Promise<SearchResult>;
  stop(): void;
  dispose(): void;
}

export interface StockfishWorkerOptions {
  /** URL of the engine script, e.g. "engine/stockfish-18-lite-single.js". The .wasm must sit beside it. */
  scriptUrl: string;
  name?: string;
  hashMb?: number;
  initTimeoutMs?: number;
}

/** Stockfish (WASM) running in a Web Worker, spoken to over UCI. */
export class StockfishWorkerEngine implements ChessEngine {
  readonly name: string;
  private w: Worker | null = null;
  private listeners = new Set<(line: string) => void>();
  private searching: Promise<SearchResult> | null = null;
  private stale = 0;

  constructor(private o: StockfishWorkerOptions) { this.name = o.name ?? 'Stockfish 18 Lite'; }

  async init(): Promise<void> {
    const w = new Worker(this.o.scriptUrl);
    this.w = w;
    w.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const l of this.listeners) l(line);
    };
    const failed = new Promise<never>((_, rej) => {
      w.onerror = (ev) => rej(new Error(`engine worker error: ${ev.message || 'load failed'}`));
    });
    await Promise.race([
      this.waitFor((l) => l === 'uciok', () => this.send('uci'), this.o.initTimeoutMs ?? 20000),
      failed,
    ]);
    this.send(`setoption name Hash value ${this.o.hashMb ?? 16}`);
    await this.waitFor((l) => l === 'readyok', () => this.send('isready'), 20000);
  }

  private send(cmd: string): void { this.w?.postMessage(cmd); }

  private waitFor(pred: (l: string) => boolean, kick: () => void, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.listeners.delete(fn); reject(new Error('engine timeout')); }, timeoutMs);
      const fn = (l: string) => { if (pred(l)) { clearTimeout(t); this.listeners.delete(fn); resolve(l); } };
      this.listeners.add(fn);
      kick();
    });
  }

  async search(fen: string, opts: SearchOptions, onInfo?: (i: SearchInfo) => void): Promise<SearchResult> {
    if (!this.w) throw new Error('engine not initialised');
    if (this.searching) { this.stale++; this.send('stop'); await this.searching.catch(() => undefined); }
    const t0 = performance.now();
    let last: SearchInfo | undefined;
    const lines = new Map<number, SearchInfo>();
    const run = new Promise<SearchResult>((resolve) => {
      const fn = (l: string) => {
        if (l.startsWith('info ') && l.includes(' pv ') && !l.includes(' upperbound') && !l.includes(' lowerbound')) {
          const i = parseInfo(l);
          lines.set(i.multipv, i);
          if (i.multipv === 1) { last = i; if (this.stale === 0) onInfo?.(i); }
        } else if (l.startsWith('bestmove')) {
          this.listeners.delete(fn);
          const [, best, , ponder] = l.split(/\s+/);
          // Keep only lines from the final depth band so scores are comparable.
          const all = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
          const top = all[0]?.depth ?? 0;
          const comparable = all.filter((x) => x.depth >= top - 1);
          resolve({ bestMove: best ?? '(none)', ponder, info: last, lines: comparable, elapsedMs: performance.now() - t0 });
        }
      };
      this.listeners.add(fn);
    });
    this.searching = run;
    this.send(`setoption name MultiPV value ${Math.max(1, opts.multiPv ?? 1)}`);
    if (opts.elo) {
      this.send('setoption name UCI_LimitStrength value true');
      this.send(`setoption name UCI_Elo value ${Math.round(opts.elo)}`);
    } else {
      this.send('setoption name UCI_LimitStrength value false');
    }
    this.send(`setoption name Skill Level value ${opts.skill ?? 20}`);
    this.send(`position fen ${fen}`);
    const parts = ['go'];
    if (opts.depth) parts.push('depth', String(opts.depth));
    if (opts.movetimeMs) parts.push('movetime', String(opts.movetimeMs));
    if (parts.length === 1) parts.push('movetime', '1000');
    this.send(parts.join(' '));
    const res = await run;
    if (this.searching === run) this.searching = null;
    if (this.stale > 0) this.stale--;
    return res;
  }

  stop(): void { this.send('stop'); }
  dispose(): void { this.w?.terminate(); this.w = null; this.listeners.clear(); }
}

export function parseInfo(line: string): SearchInfo {
  const tok = line.split(/\s+/);
  const info: SearchInfo = { depth: 0, multipv: 1, pv: [] };
  for (let i = 0; i < tok.length; i++) {
    const k = tok[i];
    if (k === 'depth') info.depth = Number(tok[++i]);
    else if (k === 'nps') info.nps = Number(tok[++i]);
    else if (k === 'multipv') info.multipv = Number(tok[++i]);
    else if (k === 'score') {
      const kind = tok[++i]; const v = Number(tok[++i]);
      if (kind === 'cp') info.scoreCp = v; else if (kind === 'mate') info.mate = v;
    } else if (k === 'pv') { info.pv = tok.slice(i + 1); break; }
  }
  return info;
}

export * from './levels.js';
