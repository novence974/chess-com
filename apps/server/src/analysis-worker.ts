/**
 * The analysis service: Stockfish behind a small HTTP API, built to run on demand (Cloud Run with
 * scale to zero, one analysis per instance). It knows nothing of players, ratings or storage:
 * the game server sends a finished game and stores the report it gets back.
 *
 *   GET  /health    { ok, engine, busy }
 *   POST /analyse   Authorization: Bearer <ANALYSIS_TOKEN>
 *                   body { gameId, startFen, moves: uci[], spentMs?: number[] }
 *                   200 { report, budget } | 400 bad game | 401 | 413 too large | 429 busy | 504 over time
 *
 * Limits keep one request from running away with the CPU: a cap on plies and body size, one
 * analysis at a time per instance, and a deadline after which the analysis stops.
 * Stockfish (GPL-3.0) runs unmodified as a separate process; nothing here links it.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Evaluator, ReportInput } from '@arab-chess/analysis';
import { runAnalysis } from './analysis-run.ts';

export interface AnalysisWorkerOptions {
  port: number;
  token: string;
  evaluator: Evaluator;
  /** Longest game accepted, in plies. Default 400. */
  maxPlies?: number;
  /** Largest request body. Default 64 KB. */
  maxBodyBytes?: number;
  /** Analyses running at once in this instance. Default 1 (one engine process). */
  maxConcurrent?: number;
  /** Stop an analysis after this long. Default 240 s (under Cloud Run's request timeout). */
  deadlineMs?: number;
  log?: (msg: string) => void;
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const FEN = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) \d{1,4} \d{1,4}$/;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Check a request body and turn it into a report input, or say what is wrong. */
export function parseGame(body: unknown, maxPlies: number): ReportInput | string {
  if (!body || typeof body !== 'object') return 'body must be a JSON object';
  const b = body as Record<string, unknown>;
  if (typeof b.gameId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(b.gameId)) return 'gameId';
  if (typeof b.startFen !== 'string' || !FEN.test(b.startFen)) return 'startFen';
  if (!Array.isArray(b.moves) || !b.moves.length || !b.moves.every((m) => typeof m === 'string' && UCI.test(m))) return 'moves';
  if (b.moves.length > maxPlies) return `moves: at most ${maxPlies} plies`;
  let spentMs: number[] | undefined;
  if (b.spentMs !== undefined) {
    if (!Array.isArray(b.spentMs) || b.spentMs.length > b.moves.length || !b.spentMs.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)) return 'spentMs';
    spentMs = b.spentMs as number[];
  }
  return { gameId: b.gameId, startFen: b.startFen, moves: b.moves as string[], ...(spentMs ? { spentMs } : {}) };
}

export async function startAnalysisWorker(o: AnalysisWorkerOptions) {
  const want = digest(o.token);
  const maxPlies = o.maxPlies ?? 400;
  const maxBody = o.maxBodyBytes ?? 64 * 1024;
  const maxConcurrent = o.maxConcurrent ?? 1;
  const deadlineMs = o.deadlineMs ?? 240_000;
  let busy = 0;

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage) => new Promise<string | null>((resolve, reject) => {
    let size = 0; const parts: Buffer[] = [];
    // Past the limit, keep reading (and dropping) so the client still gets its 413.
    req.on('data', (c: Buffer) => { size += c.length; if (size <= maxBody) parts.push(c); });
    req.on('end', () => resolve(size > maxBody ? null : Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });

  const server = createServer(async (req, res) => {
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/health' && req.method === 'GET') return send(res, 200, { ok: true, engine: o.evaluator.engine, busy });
      if (path !== '/analyse') return send(res, 404, { error: 'not found' });
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' }, { allow: 'POST' });

      const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      if (!auth || !timingSafeEqual(digest(auth[1]!), want)) return send(res, 401, { error: 'unauthorised' });
      if (busy >= maxConcurrent) return send(res, 429, { error: 'busy' }, { 'retry-after': '5' });

      if (Number(req.headers['content-length'] ?? 0) > maxBody) return send(res, 413, { error: `body over ${maxBody} bytes` }, { connection: 'close' });
      const raw = await readBody(req);
      if (raw === null) return send(res, 413, { error: `body over ${maxBody} bytes` });
      let json: unknown;
      try { json = JSON.parse(raw); } catch { return send(res, 400, { error: 'invalid JSON' }); }
      const input = parseGame(json, maxPlies);
      if (typeof input === 'string') return send(res, 400, { error: `invalid ${input}` });

      busy++;
      const started = Date.now();
      let overTime = false;
      const timer = setTimeout(() => { overTime = true; }, deadlineMs);
      let closed = false;
      res.on('close', () => { if (!res.writableEnded) closed = true; });
      try {
        const result = await runAnalysis(input, o.evaluator, () => overTime || closed);
        if (overTime) return send(res, 504, { error: `stopped after ${deadlineMs} ms` });
        if (closed) return;
        o.log?.(`analysed ${input.gameId}: ${input.moves.length} plies, ${result.budget.positions} positions in ${Date.now() - started} ms`);
        return send(res, 200, result);
      } finally { clearTimeout(timer); busy--; }
    } catch (e) {
      o.log?.(`analysis failed: ${(e as Error).message}`);
      if (!res.headersSent) send(res, 500, { error: 'analysis failed' });
    }
  });

  await new Promise<void>((resolve) => server.listen(o.port, resolve));
  const addr = server.address();
  return {
    port: typeof addr === 'object' && addr ? addr.port : o.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
