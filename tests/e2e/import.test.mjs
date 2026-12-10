/**
 * Importing a player's games from Lichess and Chess.com on the player page. The two sites are
 * stood in for by intercepted requests (same response shapes as their public APIs), so the test
 * runs offline; the games then join the player's page and are analysed by محرك العرب.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4187;
let server, browser;

before(async () => {
  server = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { cwd: 'apps/web', stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

const lichessGame = { id: 'li000001', variant: 'standard', speed: 'blitz', createdAt: Date.UTC(2026, 10, 1), lastMoveAt: Date.UTC(2026, 10, 1, 0, 5), status: 'mate',
  players: { white: { user: { name: 'KhalilChess', id: 'khalilchess' } }, black: { user: { name: 'Opp', id: 'opp' } } }, winner: 'white',
  moves: 'e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#', clock: { initial: 180, increment: 0 }, clocks: [18000, 18000, 17900, 17800, 17700, 17000, 17600] };
const ccPgn = '[White "Opp2"]\n[Black "KhalilC"]\n[Result "0-1"]\n\n1. f3 {[%clk 0:03:00]} 1... e5 {[%clk 0:02:59]} 2. g4 {[%clk 0:02:58]} 2... Qh4# {[%clk 0:02:57]} 0-1';

test('import from Lichess and Chess.com: games join my page and are analysed', { timeout: 120000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('arab-chess:nameMe', JSON.stringify('خليل')));
  await ctx.route('https://lichess.org/api/games/user/**', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: { 'access-control-allow-origin': '*' }, body: `${JSON.stringify(lichessGame)}\n` }));
  await ctx.route('https://api.chess.com/pub/player/**', (r) => {
    const u = r.request().url();
    const json = (b) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (u.endsWith('/games/archives')) return json({ archives: ['https://api.chess.com/pub/player/khalilc/games/2026/11'] });
    return json({ games: [{ url: 'https://www.chess.com/game/live/1', uuid: 'cc-1', pgn: ccPgn, time_control: '180', time_class: 'blitz', end_time: 1764000000, rules: 'chess', white: { username: 'Opp2', result: 'checkmated' }, black: { username: 'KhalilC', result: 'win' } }] });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/player.html?import=1`);
  await page.waitForSelector('#import');

  await page.fill('#import input', 'KhalilChess');
  await page.click('#import button');
  await page.waitForFunction(() => /استوردنا 1/.test(document.querySelector('#import [role=status]').textContent));

  await page.selectOption('#import select[aria-label="الموقع"]', 'chesscom');
  await page.fill('#import input', 'KhalilC');
  await page.click('#import button');
  await page.waitForFunction(() => /استوردنا 1/.test(document.querySelector('#import [role=status]').textContent));

  // Importing again adds nothing.
  await page.click('#import button');
  await page.waitForFunction(() => /موجودة في سجلك/.test(document.querySelector('#import [role=status]').textContent));

  // Both games are on خليل's card, and the analysis finishes for them.
  await page.waitForFunction(() => /2 مباراة/.test(document.querySelector('.player-card')?.textContent ?? ''), null, { timeout: 10000 });
  await page.goto(`http://localhost:${PORT}/player.html?p=${encodeURIComponent('خليل')}`);
  await page.waitForFunction(() => !document.body.textContent.includes('يُحلَّل…'), null, { timeout: 90000 });
  assert.match(await page.textContent('main'), /Opp2/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
