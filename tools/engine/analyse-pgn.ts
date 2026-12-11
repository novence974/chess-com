/**
 * Analyse one PGN with the same pipeline the site and the server use, and print every move's
 * grade and explanation. For checking the analysis on real games.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parsePgn } from '../../packages/chess-core/src/index.ts';
import { analyseGame, engineEvaluator, keyMoments } from '../../packages/analysis/src/index.ts';
import { UciProcessEngine } from '../../apps/server/src/uci-process.ts';
const [pgnPath, movetime = '500', enginePath] = process.argv.slice(2);
if (!pgnPath) { console.error('usage: node --experimental-strip-types tools/engine/analyse-pgn.ts game.pgn [movetimeMs] [uci-engine-path]'); process.exit(2); }
const p = parsePgn(readFileSync(pgnPath, 'utf8'));
// Our own engine by default; pass a Stockfish binary path to compare.
const eng = new UciProcessEngine(enginePath ? { path: enginePath } : { path: process.execPath, args: [fileURLToPath(new URL('./arab-engine-uci.mjs', import.meta.url))] });
await eng.start();
const t = Date.now();
const r = await analyseGame({ gameId: 'real', startFen: p.startFen, moves: p.moves }, engineEvaluator(eng, { movetimeMs: Number(movetime), depth: 18, multiPv: 2 }));
console.log('ms', Date.now() - t, r.meta.engine);
for (const m of r.moves) console.log(m.ply, m.mover, m.san.padEnd(7), String(m.evalBefore).padStart(6), String(m.evalAfter).padStart(6), m.grade.padEnd(11), m.bestSan.padEnd(6), m.kind ?? '', m.motifs.map((x) => x.kind ?? x).join(','), m.why ? '| ' + m.why : '', m.fix ? '| ' + m.fix : '');
console.log(JSON.stringify(r.sides, null, 1));
for (const side of ['w', 'b'] as const) { const k = keyMoments(r, side); console.log(side, 'errors', k.errors.map((m) => m.san), 'highlights', k.highlights.map((m) => m.san), 'missed', k.missed.map((m) => m.san)); }
await eng.quit();
