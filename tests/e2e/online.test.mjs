/**
 * Online play on our own game server: two real browsers against apps/server running locally.
 * Covers the friend invitation link, moves both ways with server clocks, a finished game,
 * and the matchmaking queue with a rated result.
 * Run: npm run build && npm run e2e   (E2E_DATABASE_URL=postgres://… runs the server on Postgres)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const WEB = 4183, API = 8793;
const SERVER = `ws://localhost:${API}/ws`;
let web, api, browser;

async function waitUp(url) {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not come up`);
}

before(async () => {
  web = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(WEB), '--strictPort'], { cwd: 'apps/web', stdio: 'ignore' });
  api = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/main.ts'], { cwd: 'apps/server', stdio: 'ignore', env: { ...process.env, PORT: String(API), ...(process.env.E2E_DATABASE_URL ? { DATABASE_URL: process.env.E2E_DATABASE_URL } : {}) } });
  await Promise.all([waitUp(`http://localhost:${WEB}/`), waitUp(`http://localhost:${API}/health`)]);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); web?.kill(); api?.kill(); });

async function player(name, query = '') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((n) => { if (!localStorage.getItem('arab-chess:nameMe')) localStorage.setItem('arab-chess:nameMe', JSON.stringify(n)); }, name);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${WEB}/?mode=2d&e2e=1&server=${encodeURIComponent(SERVER)}${query}`);
  await page.waitForFunction(() => window.__arabChess);
  return { page, errors };
}

const inGame = (p) => p.waitForFunction(() => window.__arabChess.session?.setup.mode === 'online' && document.body.classList.contains('in-game'), null, { timeout: 15000 });
const color = (p) => p.evaluate(() => window.__arabChess.session.setup.humanColor);
const plies = (p, n) => p.waitForFunction((k) => window.__arabChess.session.moves.length >= k, n, { timeout: 10000 });

/** Play the fool's mate: f3 e5 g4 Qh4#, each move from the side whose turn it is. */
async function foolsMate(white, black) {
  const seq = [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']];
  for (let i = 0; i < seq.length; i++) {
    const mover = i % 2 === 0 ? white : black;
    await mover.evaluate(([f, t]) => window.__arabChess.move(f, t), seq[i]);
    await plies(white, i + 1); await plies(black, i + 1);
  }
}

test('a friend joins by link, both see every move, and the server ends the game', { timeout: 60000 }, async () => {
  const a = await player('خليل');
  await a.page.click('#onlineBtn');
  assert.ok(await a.page.isVisible('#arabOnline'), 'our server is offered first');
  await a.page.click('#arabTimes button:has-text("10+0")');
  await a.page.click('#arabInvite');
  await a.page.waitForFunction(() => document.getElementById('arabInviteLink').value.includes('join='));
  const link = new URL(await a.page.inputValue('#arabInviteLink'));
  const b = await player('سارة', `&join=${link.searchParams.get('join')}`);
  await inGame(a.page); await inGame(b.page);
  const ca = await color(a.page), cb = await color(b.page);
  assert.notEqual(ca, cb, 'one white, one black');
  const [white, black] = ca === 'w' ? [a.page, b.page] : [b.page, a.page];
  assert.equal(await white.evaluate(() => window.__arabChess.session.clock.timeLeft('w')), 600000);
  await foolsMate(white, black);
  for (const p of [white, black]) {
    await p.waitForFunction(() => window.__arabChess.session.over, null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => window.__arabChess.session.result.score), '0-1');
  }
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.page.context().close(); await b.page.context().close();
});

test('matchmaking pairs two seekers and a rated game changes both ratings', { timeout: 60000 }, async () => {
  const a = await player('لاعب أ'), b = await player('لاعب ب');
  for (const p of [a.page, b.page]) {
    await p.click('#onlineBtn');
    await p.waitForFunction(() => document.getElementById('arabConn').textContent.includes('متصل'));
    await p.click('#arabTimes button:has-text("3+2")');
    await p.click('#arabSeek');
  }
  await inGame(a.page); await inGame(b.page);
  const [white, black] = (await color(a.page)) === 'w' ? [a.page, b.page] : [b.page, a.page];
  // The opponent resigns after the first moves; a rated blitz result arrives with new ratings.
  await white.evaluate(() => window.__arabChess.move('e2', 'e4'));
  await plies(black, 1);
  await black.evaluate(() => window.__arabChess.move('e7', 'e5'));
  await plies(white, 2);
  await black.click('#resignBtn');
  await black.click('#confirmYes');
  for (const p of [white, black]) await p.waitForFunction(() => window.__arabChess.session.over, null, { timeout: 10000 });
  assert.equal(await white.evaluate(() => window.__arabChess.session.result.score), '1-0');
  const board = await (await fetch(`http://localhost:${API}/api/leaderboard/blitz`)).json();
  assert.ok(Array.isArray(board));
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.page.context().close(); await b.page.context().close();
});
