/**
 * Entry point of the analysis service (Cloud Run). Configuration from the environment:
 *   PORT                 set by Cloud Run (default 8080)
 *   ANALYSIS_TOKEN       shared secret the game server sends (required)
 *   STOCKFISH_PATH       UCI engine executable (default /usr/local/bin/stockfish)
 *   ANALYSIS_MOVETIME_MS time per position, capped at 1000 (default 300)
 *   ANALYSIS_MAX_PLIES   longest game accepted (default 400)
 *   ANALYSIS_DEADLINE_MS stop an analysis after this long (default 240000)
 *   STOCKFISH_THREADS    engine threads (default 1)    STOCKFISH_HASH_MB  hash size (default 64)
 */
import { engineEvaluator } from '@arab-chess/analysis';
import { UciProcessEngine } from './uci-process.ts';
import { startAnalysisWorker } from './analysis-worker.ts';

const env = process.env;
const token = env.ANALYSIS_TOKEN ?? '';
if (token.length < 16) { console.error('ANALYSIS_TOKEN (16+ characters) is required'); process.exit(1); }

const engine = new UciProcessEngine({
  path: env.STOCKFISH_PATH || '/usr/local/bin/stockfish',
  options: { Threads: Number(env.STOCKFISH_THREADS ?? 1), Hash: Number(env.STOCKFISH_HASH_MB ?? 64) },
});
await engine.start();
const movetimeMs = Math.min(1000, Math.max(50, Number(env.ANALYSIS_MOVETIME_MS ?? 300)));
const evaluator = engineEvaluator(engine, { movetimeMs, multiPv: 2 });

const w = await startAnalysisWorker({
  port: Number(env.PORT ?? 8080),
  token,
  evaluator,
  maxPlies: Number(env.ANALYSIS_MAX_PLIES ?? 400),
  deadlineMs: Number(env.ANALYSIS_DEADLINE_MS ?? 240_000),
  log: (m) => console.log(m),
});
console.log(`analysis service on :${w.port} with ${engine.name} ${engine.id}, ${movetimeMs} ms per position`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { engine.quit(); void w.close().then(() => process.exit(0)); });
