/**
 * @arab-chess/engine
 * Every chess engine sits behind `ChessEngine`. The app's engine is محرك العرب
 * (Arab Engine): our own engine, written from scratch in Rust (see /engine) and
 * compiled to WebAssembly. It runs in a Web Worker and speaks UCI, so
 * `UciWorkerEngine` drives it (and would drive any other UCI worker engine).
 */
export interface SearchOptions {
  /** Hard limit in ms. */
  movetimeMs?: number;
  depth?: number;
  /** 0..20 "Skill Level" for engines that support it (محرك العرب ignores it). */
  skill?: number;
  /** Report this many best lines (MultiPV). Default 1. */
  multiPv?: number;
  /** UCI_LimitStrength Elo for engines that support it (محرك العرب ignores it). */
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
  /** What the engine reports about itself (UCI "id name"), e.g. "Arab Engine 0.2.0". Recorded with every analysis. */
  readonly id?: string;
  init(): Promise<void>;
  /** Search the position (FEN). Cancels any running search. */
  search(fen: string, opts: SearchOptions, onInfo?: (i: SearchInfo) => void): Promise<SearchResult>;
  stop(): void;
  dispose(): void;
}

export interface UciWorkerOptions {
  /** URL of the worker script, e.g. "arab-engine/arab-engine.js". Its .wasm sits beside it. */
  scriptUrl: string;
  name?: string;
  hashMb?: number;
  initTimeoutMs?: number;
}

/** A UCI engine (WASM) running in a Web Worker. */
export class UciWorkerEngine implements ChessEngine {
  readonly name: string;
  id = '';
  private w: Worker | null = null;
  private listeners = new Set<(line: string) => void>();
  private searching: Promise<SearchResult> | null = null;
  private stale = 0;

  constructor(private o: UciWorkerOptions) { this.name = o.name ?? 'UCI engine'; }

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
    const idFn = (l: string) => { if (l.startsWith('id name ')) this.id = l.slice(8).trim(); };
    this.listeners.add(idFn);
    await Promise.race([
      this.waitFor((l) => l === 'uciok', () => this.send('uci'), this.o.initTimeoutMs ?? 20000),
      failed,
    ]).finally(() => this.listeners.delete(idFn));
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

/** محرك العرب, served from `<base>/arab-engine/`. */
export const ARAB_ENGINE_NAME = 'محرك العرب';

// Minimal module using a v128 result: validates only where WASM SIMD128 is supported
// (Chrome 91+, Firefox 89+, Safari 16.4+). Older browsers get the scalar build instead
// of a dead engine.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
export function supportsWasmSimd(validate: (bytes: Uint8Array) => boolean = (b) => WebAssembly.validate(b as BufferSource)): boolean {
  try { return validate(SIMD_PROBE); } catch { return false; }
}

export function createArabEngine(baseUri: string): UciWorkerEngine {
  const script = new URL('arab-engine/arab-engine.js', baseUri);
  // The worker also falls back to the scalar build if instantiation fails for any reason.
  if (!supportsWasmSimd()) script.searchParams.set('engine', 'scalar');
  return new UciWorkerEngine({ scriptUrl: script.href, name: ARAB_ENGINE_NAME, hashMb: 32 });
}

export * from './levels.js';
