/**
 * A UCI chess engine run as a separate, unmodified program (Stockfish 19 in production), spoken
 * to over stdin/stdout. Nothing of the engine is linked into our code: it is a child process,
 * so it can be swapped for any UCI engine (محرك العرب included) by changing one path.
 *
 * Implements the `SearchingEngine` shape of @arab-chess/analysis, so `engineEvaluator` turns it
 * into the analysis `Evaluator`. Searches run one at a time; a crashed or stuck engine is
 * restarted on the next search.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { SearchingEngine } from '@arab-chess/analysis';

export interface UciLine { scoreCp?: number; mate?: number; pv: string[]; depth: number; multipv: number }

export interface UciProcessOptions {
  /** Engine executable (e.g. /usr/local/bin/stockfish). */
  path: string;
  args?: string[];
  /** UCI options set once after start, e.g. { Threads: 1, Hash: 64 }. */
  options?: Record<string, string | number>;
  /** Extra time allowed beyond movetime before the search is abandoned and the engine restarted. */
  graceMs?: number;
}

/** Parse one "info …" line (null for lines without a principal variation). */
export function parseInfoLine(line: string): UciLine | null {
  const t = line.trim().split(/\s+/);
  if (t[0] !== 'info') return null;
  const out: UciLine = { pv: [], depth: 0, multipv: 1 };
  let hasScore = false;
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') out.depth = Number(t[++i]);
    else if (k === 'multipv') out.multipv = Number(t[++i]);
    else if (k === 'score') {
      const kind = t[++i], v = Number(t[++i]);
      if (kind === 'cp') out.scoreCp = v; else if (kind === 'mate') out.mate = v;
      hasScore = true;
      if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') return null; // not an exact score
    } else if (k === 'pv') { out.pv = t.slice(i + 1); break; }
  }
  return hasScore && out.pv.length ? out : null;
}

export class UciProcessEngine implements SearchingEngine {
  name = 'UCI';
  id = 'unknown';
  private proc: ChildProcessWithoutNullStreams | null = null;
  private listener: ((line: string) => void) | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private multiPv = 1;
  private starting: Promise<void> | null = null;

  private readonly o: UciProcessOptions;
  constructor(o: UciProcessOptions) {
    this.o = o;
  }

  /** Start the engine and read its name ("id name Stockfish 19" → name Stockfish, id 19). */
  start(): Promise<void> {
    if (this.proc) return Promise.resolve();
    this.starting ??= (async () => {
      const p = spawn(this.o.path, this.o.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = p;
      p.on('exit', () => { if (this.proc === p) this.proc = null; });
      p.on('error', () => { if (this.proc === p) this.proc = null; });
      p.stdin.on('error', () => undefined);
      createInterface({ input: p.stdout }).on('line', (l) => this.listener?.(l));
      await this.until('uci', (l) => {
        const m = /^id name (\S+)\s*(.*)$/.exec(l);
        if (m) { this.name = m[1]!; this.id = m[2]!.trim() || 'unknown'; }
        return l === 'uciok';
      }, 10_000);
      for (const [k, v] of Object.entries(this.o.options ?? {})) this.write(`setoption name ${k} value ${v}`);
      this.multiPv = 1;
      await this.until('isready', (l) => l === 'readyok', 10_000);
    })().finally(() => { this.starting = null; });
    return this.starting;
  }

  search(fen: string, o: { movetimeMs?: number; depth?: number; multiPv?: number }): Promise<{ bestMove: string; info?: UciLine; lines: UciLine[] }> {
    const run = async () => {
      await this.start();
      const multiPv = Math.max(1, o.multiPv ?? 1);
      if (multiPv !== this.multiPv) { this.write(`setoption name MultiPV value ${multiPv}`); this.multiPv = multiPv; }
      this.write(`position fen ${fen}`);
      const lines = new Map<number, UciLine>();
      let bestMove = '';
      const go = o.depth ? `go depth ${o.depth}` : `go movetime ${o.movetimeMs ?? 1000}`;
      const limit = (o.movetimeMs ?? 30_000) + (this.o.graceMs ?? 5000);
      await this.until(go, (l) => {
        const info = parseInfoLine(l);
        if (info) { const prev = lines.get(info.multipv); if (!prev || info.depth >= prev.depth) lines.set(info.multipv, info); }
        const bm = /^bestmove (\S+)/.exec(l);
        if (bm) { bestMove = bm[1]!; return true; }
        return false;
      }, limit);
      const sorted = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      return { bestMove, info: sorted[0], lines: sorted };
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  quit(): void {
    const p = this.proc;
    this.proc = null;
    if (!p) return;
    try { p.stdin.write('quit\n'); } catch { /* already gone */ }
    setTimeout(() => p.kill('SIGKILL'), 500).unref();
  }

  private write(s: string) { this.proc?.stdin.write(`${s}\n`); }

  /** Send a command and resolve when `done` accepts a line; on timeout or exit, kill and reject. */
  private until(cmd: string, done: (line: string) => boolean, timeoutMs: number): Promise<void> {
    const p = this.proc;
    if (!p) return Promise.reject(new Error('engine not running'));
    return new Promise<void>((resolve, reject) => {
      const finish = (err?: Error) => {
        clearTimeout(timer); p.off('exit', onExit); this.listener = null;
        if (err) { if (this.proc === p) this.proc = null; p.kill('SIGKILL'); reject(err); } else resolve();
      };
      const onExit = () => finish(new Error('engine exited'));
      const timer = setTimeout(() => finish(new Error(`engine timeout on "${cmd}"`)), timeoutMs);
      p.once('exit', onExit);
      this.listener = (l) => { if (done(l)) finish(); };
      this.write(cmd);
    });
  }
}
