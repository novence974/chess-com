import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { engineEvaluator } from '@arab-chess/analysis';
import { parseInfoLine, UciProcessEngine } from './uci-process.ts';

const FAKE = fileURLToPath(new URL('./fixtures/fake-uci.ts', import.meta.url));
export const fakeEngine = () => new UciProcessEngine({ path: process.execPath, args: ['--experimental-strip-types', '--no-warnings', FAKE] });

test('parses UCI info lines', () => {
  assert.deepEqual(parseInfoLine('info depth 22 seldepth 30 multipv 2 score cp -35 nodes 1 nps 2 pv e7e5 g1f3'), { depth: 22, multipv: 2, scoreCp: -35, pv: ['e7e5', 'g1f3'] });
  assert.deepEqual(parseInfoLine('info depth 9 score mate -3 pv h7h8'), { depth: 9, multipv: 1, mate: -3, pv: ['h7h8'] });
  assert.equal(parseInfoLine('info depth 9 score cp 10 lowerbound pv e2e4'), null);
  assert.equal(parseInfoLine('info string NNUE enabled'), null);
  assert.equal(parseInfoLine('bestmove e2e4'), null);
});

const engines: UciProcessEngine[] = [];
after(() => { for (const e of engines) e.quit(); });

test('runs a UCI engine as a separate process: name, MultiPV, queued searches, restart after a crash', async () => {
  const e = fakeEngine(); engines.push(e);
  await e.start();
  assert.equal(e.name, 'FakeFish'); assert.equal(e.id, '1.0');
  const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const [a, b] = await Promise.all([e.search(fen, { movetimeMs: 50, multiPv: 2 }), e.search('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { movetimeMs: 50 })]);
  assert.equal(a.bestMove, 'd1d8', 'back-rank mate found');
  assert.equal(a.lines.length, 2); assert.equal(a.lines[0]!.mate, 1);
  assert.equal(b.lines.length, 1);
  // The engine dies: the next search starts a fresh one.
  (e as any).proc.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 100));
  const c = await e.search(fen, { movetimeMs: 50 });
  assert.equal(c.bestMove, 'd1d8');
  // Through the analysis Evaluator: white-POV scores, engine identity recorded.
  const ev = engineEvaluator(e, { movetimeMs: 50 });
  assert.deepEqual(ev.engine, { name: 'FakeFish', version: '1.0' });
  const p = await ev.evaluate(fen);
  assert.equal(p.best, 'd1d8'); assert.equal(p.mate, 1); assert.ok(p.eval > 1000);
});

test('a missing executable fails cleanly', async () => {
  const e = new UciProcessEngine({ path: '/nonexistent/stockfish' }); engines.push(e);
  await assert.rejects(e.search('8/8/8/8/8/8/8/K6k w - - 0 1', { movetimeMs: 10 }));
});

/** The real thing, when installed here (STOCKFISH_PATH or `stockfish` on PATH). */
const real = process.env.STOCKFISH_PATH ?? (() => { try { return execFileSync('which', ['stockfish']).toString().trim(); } catch { return ''; } })();
test('real Stockfish over UCI', { skip: real ? false : 'Stockfish not installed' }, async () => {
  const e = new UciProcessEngine({ path: real, options: { Threads: 1, Hash: 16 } }); engines.push(e);
  await e.start();
  assert.equal(e.name, 'Stockfish');
  const ev = engineEvaluator(e, { movetimeMs: 200 });
  const p = await ev.evaluate('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
  assert.equal(p.best, 'd1d8'); assert.equal(p.mate, 1);
  const q = await ev.evaluate('6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1');
  assert.ok(Math.abs(q.eval) < 1500, 'black to move is not mated');
});
