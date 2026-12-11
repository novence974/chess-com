/**
 * The analysis service and the game server's client for it: auth, limits, one analysis at a time,
 * and retries while the service is busy or waking up.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { engineEvaluator, type Evaluator } from '@arab-chess/analysis';
import { UciProcessEngine } from './uci-process.ts';
import { startAnalysisWorker, parseGame } from './analysis-worker.ts';
import { remoteRunner, RemoteAnalysisError } from './analysis-run.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const GAME = { gameId: 'g1', startFen: START, moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6'], spentMs: [1000, 1000, 2000, 1500, 3000, 2500] };
const TOKEN = 'test-token-0123456789';

const engine = new UciProcessEngine({ path: process.execPath, args: ['--experimental-strip-types', '--no-warnings', fileURLToPath(new URL('./fixtures/fake-uci.ts', import.meta.url))] });
const real = engineEvaluator(engine, { movetimeMs: 20 });
/** Holds each evaluation until released, so a test can catch the worker mid-analysis. */
let gate: Promise<void> | null = null;
const evaluator: Evaluator = { get engine() { return real.engine; }, settings: real.settings, async evaluate(fen) { if (gate) await gate; return real.evaluate(fen); } };

let w: Awaited<ReturnType<typeof startAnalysisWorker>>;
let base = '';
before(async () => {
  await engine.start();
  w = await startAnalysisWorker({ port: 0, token: TOKEN, evaluator, maxPlies: 10, maxBodyBytes: 4096 });
  base = `http://localhost:${w.port}`;
});
after(async () => { await w.close(); engine.quit(); });

const post = (body: unknown, token = TOKEN) => fetch(`${base}/analyse`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health names the engine without a token', async () => {
  const j = await (await fetch(`${base}/health`)).json() as any;
  assert.equal(j.ok, true);
  assert.equal(typeof j.engine.name, 'string');
  assert.equal(j.busy, 0);
});

test('a wrong or missing token is refused', async () => {
  assert.equal((await post(GAME, 'wrong-token-0123456789')).status, 401);
  assert.equal((await fetch(`${base}/analyse`, { method: 'POST', body: '{}' })).status, 401);
});

test('bad games and oversized bodies are refused before any engine work', async () => {
  assert.equal((await post({ ...GAME, moves: ['e2e4', 'zz'] })).status, 400);
  assert.equal((await post({ ...GAME, startFen: 'not a fen' })).status, 400);
  assert.equal((await post({ ...GAME, moves: Array(11).fill('e2e4') })).status, 400, 'over maxPlies');
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await post({ ...GAME, pad: 'x'.repeat(5000) })).status, 413);
  assert.equal(typeof parseGame({ ...GAME, spentMs: [1, -2] }, 10), 'string');
});

test('a finished game comes back as a report with what it cost', async () => {
  const r = await post(GAME);
  assert.equal(r.status, 200);
  const j = await r.json() as any;
  assert.equal(j.report.moves.length, GAME.moves.length);
  assert.equal(j.budget.positions > 0, true);
  assert.equal(typeof j.report.meta.analyzer, 'string');
});

test('one analysis at a time: a second request while busy gets 429', async () => {
  let release!: () => void;
  gate = new Promise((r) => { release = r; });
  const first = post(GAME);
  await new Promise((r) => setTimeout(r, 100));
  const second = await post(GAME);
  assert.equal(second.status, 429);
  assert.equal(second.headers.get('retry-after'), '5');
  gate = null; release();
  assert.equal((await first).status, 200);
});

test('the remote runner analyses on the service and learns its engine', async () => {
  const runner = remoteRunner({ url: `${base}/`, token: TOKEN });
  assert.equal(runner.engine, null);
  await runner.refresh();
  assert.equal(runner.engine?.name, real.engine.name);
  const res = await runner.run(GAME, () => false);
  assert.equal(res.report.moves.length, GAME.moves.length);
});

test('the remote runner retries while busy or waking, and not on a wrong token', async () => {
  let calls = 0;
  const waits: number[] = [];
  const flaky = (async (url: string, init?: RequestInit) => {
    calls++;
    if (calls < 3) return new Response('{}', { status: calls === 1 ? 503 : 429 });
    return fetch(url, init);
  }) as typeof fetch;
  const runner = remoteRunner({ url: base, token: TOKEN, fetch: flaky, sleep: async (ms) => { waits.push(ms); } });
  const res = await runner.run(GAME, () => false);
  assert.equal(res.report.moves.length, GAME.moves.length);
  assert.deepEqual(waits, [5000, 10000]);

  calls = 0;
  const bad = remoteRunner({ url: base, token: 'wrong-token-0123456789', sleep: async () => {} });
  await assert.rejects(bad.run(GAME, () => false), (e) => e instanceof RemoteAnalysisError && e.status === 401);
});
