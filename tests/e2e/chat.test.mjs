/**
 * Game chat notices, chosen in the settings: a red mark on the chat button, a 3-second pop-up,
 * or chat switched off. Lichess is stood in for by intercepted requests (Board API shapes).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4188;
let server, browser;

before(async () => {
  server = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { cwd: 'apps/web', stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

const ME = { id: 'khalilzh', username: 'Khalilzh' };
const gameFull = {
  type: 'gameFull', id: 'g0000001', rated: false, speed: 'rapid', clock: { initial: 600000, increment: 0 },
  white: { id: 'dat_number', name: 'DaT_number', rating: 1500 }, black: { id: 'khalilzh', name: 'Khalilzh', rating: 1500 },
  initialFen: 'startpos', state: { type: 'gameState', moves: 'e2e4', wtime: 600000, btime: 600000, winc: 0, binc: 0, status: 'started' },
};

async function open(prefs) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(([me, prefs]) => {
    localStorage.setItem('arab-chess:lichess-token', 'tok');
    localStorage.setItem('arab-chess:lichess-user', JSON.stringify(me));
    localStorage.setItem('arab-chess:boardMode', JSON.stringify('2d'));
    if (prefs) localStorage.setItem('arab-chess:chat', JSON.stringify(prefs));
  }, [ME, prefs]);
  let pushChat = null;
  await ctx.route('https://lichess.org/**', async (r) => {
    const u = new URL(r.request().url());
    const ok = (body, type = 'application/json') => r.fulfill({ status: 200, contentType: type, headers: { 'access-control-allow-origin': '*' }, body });
    if (u.pathname === '/api/account') return ok(JSON.stringify(ME));
    if (u.pathname === '/api/account/playing') return ok(JSON.stringify({ nowPlaying: [{ gameId: 'g0000001', fullId: 'g0000001xxxx', color: 'black', speed: 'rapid', isMyTurn: true }] }));
    if (u.pathname === '/api/stream/event') return ok('', 'application/x-ndjson');
    if (u.pathname === '/api/board/game/stream/g0000001') {
      // The stream stays open: lines are pushed by the test.
      let body = `${JSON.stringify(gameFull)}\n`;
      await new Promise((res) => { pushChat = (line) => { body += `${JSON.stringify(line)}\n`; res(); }; setTimeout(res, 20000); });
      return ok(body, 'application/x-ndjson');
    }
    return ok('{}');
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/?mode=2d`);
  await page.waitForFunction(() => document.querySelector('#loading')?.classList.contains('done'));
  return { ctx, page, errors, chat: async (from, text) => { for (let i = 0; i < 50 && !pushChat; i++) await new Promise((r) => setTimeout(r, 100)); pushChat({ type: 'chatLine', username: from, text, room: 'player' }); } };
}

test('a message from the opponent: red mark and a pop-up for 3 seconds; opening the chat clears the mark', { timeout: 60000 }, async () => {
  const { ctx, page, errors, chat } = await open(null);
  await chat('DaT_number', 'gg');
  await page.waitForFunction(() => !document.querySelector('#chatBadge').hidden, null, { timeout: 15000 });
  assert.equal(await page.textContent('#chatBadge'), '1');
  assert.match(await page.textContent('#toast'), /DaT_number: gg/);
  assert.equal(await page.isVisible('#toast'), true);
  await page.waitForFunction(() => document.querySelector('#toast').hidden, null, { timeout: 4500 });
  await page.click('#chatBtn');
  assert.equal(await page.isVisible('#chatBadge'), false);
  assert.match(await page.textContent('#chatLog'), /gg/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('chat switched off: no mark, no pop-up, nothing shown, sending closed; settings remember it', { timeout: 60000 }, async () => {
  const { ctx, page, errors, chat } = await open({ enabled: false, badge: true, popup: true });
  assert.equal(await page.isChecked('#chatEnabled'), false);
  await chat('DaT_number', 'hello?');
  await page.waitForFunction(() => !document.querySelector('#chatBtn').hidden, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  assert.equal(await page.isVisible('#chatBadge'), false);
  assert.doesNotMatch((await page.textContent('#toast')) ?? '', /hello/);
  await page.click('#chatBtn');
  assert.equal(await page.isVisible('#chatOff'), true);
  assert.equal(await page.isDisabled('#chatInput'), true);
  // Turned back on from the chat itself: the message is there.
  await page.check('#chatEnabled2');
  assert.match(await page.textContent('#chatLog'), /hello\?/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('arab-chess:chat'))), { enabled: true, badge: true, popup: true });
  assert.deepEqual(errors, []);
  await ctx.close();
});
