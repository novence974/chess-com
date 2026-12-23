/**
 * Browser smoke tests: the built site (apps/web/dist) served by `vite preview`, driven by
 * Playwright's Chromium. 3D runs on the software renderer, so it is slow but real.
 * Run: npm run build && npm run e2e
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4179;
const APP_URL = `http://localhost:${PORT}/?gl=webgl2&e2e=1`;
let server, browser;

before(async () => {
  // Run Vite's own script with node (no npx wrapper) so killing this process stops the server.
  server = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { cwd: 'apps/web', stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try { up = (await fetch(`http://localhost:${PORT}/`)).ok; } catch { /* not up yet */ }
    if (!up) await new Promise((r) => setTimeout(r, 200));
  }
  if (!up) throw new Error(`preview server did not start on port ${PORT} (run npm run build first)`);
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});

after(async () => { await browser?.close(); server?.kill(); });

async function open(opts = { viewport: { width: 1200, height: 800 } }) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver|WebGPU/i.test(m.text())) errors.push(m.text()); });
  await page.goto(APP_URL);
  await page.waitForFunction(() => window.__arabChess);
  return { page, errors };
}

test('home screen loads without errors', async () => {
  const { page, errors } = await open();
  assert.ok(await page.isVisible('#newBtn'));
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('site navigation: sidebar and flyouts on desktop, clocks on the board in a 2D game', async () => {
  const { page, errors } = await open({ viewport: { width: 1440, height: 900 } });
  assert.ok(await page.isVisible('#sidenav'));
  assert.ok(!(await page.isVisible('#tabbar')));
  // The play panel and the board sit side by side, the board clear of the navigation.
  const panel = await page.locator('.play-panel').boundingBox();
  const board = await page.locator('#board2d').boundingBox();
  const nav = await page.locator('#sidenav').boundingBox();
  assert.ok(panel.x + panel.width <= board.x && board.x + board.width <= nav.x, 'panel | board | navigation');
  await page.hover('.sn-item[data-nav=learn]');
  assert.ok(await page.isVisible('.sn-item[data-nav=learn] + .sn-fly [data-go=openings]'));
  await page.click('.sn-item[data-nav=learn] + .sn-fly [data-go=openings]');
  assert.ok(await page.isVisible('#openingsSheet'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__arabChess.goHome());
  await page.click('#homeTimes button:has-text("5+0")');
  await page.click('#quickBtn');
  await page.waitForFunction(() => window.__arabChess.session && document.body.classList.contains('in-game'));
  assert.equal(await page.evaluate(() => window.__arabChess.session.setup.tc), '5+0');
  const b2 = await page.locator('#board2d').boundingBox();
  const top = await page.locator('#plateTop').boundingBox();
  const bottom = await page.locator('#plateBottom').boundingBox();
  assert.ok(top.y + top.height <= b2.y + 1 && bottom.y >= b2.y + b2.height - 1, 'clocks above and below the board');
  assert.ok(Math.abs(top.x - b2.x) < 2 && Math.abs(top.width - b2.width) < 2, 'clocks as wide as the board');
  assert.ok(await page.isVisible('#sidePanel'));
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('site navigation on a phone: tab bar opens each section', async () => {
  const { page, errors } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  assert.ok(!(await page.isVisible('#sidenav')));
  assert.ok(await page.isVisible('#tabbar'));
  await page.tap('#tabbar [data-nav=puzzles]');
  assert.ok(await page.isVisible('#navSheet'));
  await page.tap('#navSheetList [data-go=puzzles]');
  assert.ok(await page.isVisible('#puzzleSheet'));
  // The game screen gives the whole height to the board and its tools.
  await page.evaluate(() => { window.__arabChess.goHome(); window.__arabChess.startGame({ mode: 'local', humanColor: 'w', level: 1, tc: 'none', manualClock: false }); });
  assert.ok(!(await page.isVisible('#tabbar')));
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('playing Black: the engine answers and the board faces Black in 2D and in 3D', { timeout: 180000 }, async () => {
  const { page, errors } = await open();
  await page.evaluate(() => window.__arabChess.startGame({ mode: 'ai', humanColor: 'b', level: 1, tc: '5+0', manualClock: false }));
  await page.waitForFunction(() => window.__arabChess.session?.game.history().length >= 1, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.__arabChess.host.b2.orientation), 'b');

  const plies = await page.evaluate(() => window.__arabChess.session.game.history().length);
  await page.evaluate(() => window.__arabChess.setBoardMode('3d'));
  await page.waitForFunction(() => window.__arabChess.host.is3d, null, { timeout: 150000 });
  // The camera turns toward Black within a second.
  await page.waitForTimeout(1500);
  const cam = await page.evaluate(() => { const v = window.__arabChess.view; return { a: v.camera.alpha, base: v.baseAlpha() }; });
  const diff = Math.abs(Math.atan2(Math.sin(cam.a - cam.base), Math.cos(cam.a - cam.base)));
  assert.ok(diff < 0.05, `3D camera should face Black (alpha ${cam.a}, expected ${cam.base})`);

  // Back to 2D: same game, same orientation.
  await page.evaluate(() => window.__arabChess.setBoardMode('2d'));
  assert.equal(await page.evaluate(() => window.__arabChess.host.b2.orientation), 'b');
  assert.ok(await page.evaluate(() => window.__arabChess.session.game.history().length) >= plies);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('a finished game is reviewed by the analysis system and shown on the player page', { timeout: 180000 }, async () => {
  const { page, errors } = await open();
  await page.evaluate(() => window.__arabChess.startGame({ mode: 'local', humanColor: 'w', level: 1, tc: 'none', manualClock: false }));
  for (const [f, t] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) {
    await page.evaluate(([a, b]) => window.__arabChess.move(a, b), [f, t]);
    await page.waitForTimeout(400);
  }
  // The versioned report lands in its own store (derived data kept apart from the game).
  const readReport = () => page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('arab-chess-players'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (!db.objectStoreNames.contains('reports')) { db.close(); return null; }
    const all = await new Promise((res) => { const r = db.transaction('reports').objectStore('reports').getAll(); r.onsuccess = () => res(r.result); });
    db.close();
    return all[0] ?? null;
  });
  let report = null;
  for (let i = 0; i < 120 && !report; i++) { report = await readReport(); if (!report) await page.waitForTimeout(1000); }
  assert.ok(report, 'no analysis report after two minutes');
  assert.equal(report.meta.analyzer, '2.2.0');
  assert.match(report.meta.engine.version, /\S/);
  assert.equal(report.moves.length, 4);
  assert.ok(['mistake', 'blunder'].includes(report.moves[2].grade), `g4 should be an error, got ${report.moves[2].grade}`);
  assert.ok(report.moves[2].why, 'the error is explained in Arabic');

  // Player page: the game view shows the summary card from the report.
  const pp = await page.context().newPage(); // same storage as the game page
  await pp.goto(`http://localhost:${PORT}/player.html`);
  await pp.waitForSelector('main a[href*="p="]');
  await pp.click('main a[href*="p="]');
  await pp.waitForSelector('a[href*="g="]');
  await pp.click('a[href*="g="]');
  await pp.waitForSelector('text=ملخص المباراة', { timeout: 20000 });

  // Personal coach: the player page builds a plan and a mistake memory from the report.
  await pp.goBack();
  await pp.waitForSelector('main >> text=مدربك الشخصي', { timeout: 20000 });
  const drillHref = await pp.getAttribute('a[href*="drill="]', 'href');
  assert.ok(drillHref, 'the plan offers a review of the player\'s own mistakes');
  await pp.goto(new URL(drillHref, `http://localhost:${PORT}/player.html`).href);
  await pp.waitForFunction(() => document.body.innerText.includes('مراجعة أخطائي'), null, { timeout: 30000 });
  assert.deepEqual(errors, []);
  await pp.close();
  await page.context().close();
});

test('2D board themes: picked in the settings, applied to board and pieces, remembered after reload', { timeout: 60000 }, async () => {
  const { page, errors } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.evaluate(() => window.__arabChess.startGame({ mode: 'local', humanColor: 'w', level: 1, tc: 'none', manualClock: false }));
  await page.waitForFunction(() => window.__arabChess.session && document.body.classList.contains('in-game'));
  const pieceSrc = () => page.evaluate(() => document.querySelector('.b2-piece img').getAttribute('src'));
  const before = await pieceSrc();
  await page.evaluate(() => window.__arabChess.goHome());
  // The settings sheet (opened as the navigation's settings entry does).
  await page.evaluate(() => document.getElementById('homeSettingsBtn').click());
  await page.waitForSelector('#settingsSheet #theme2d .theme-tile', { state: 'visible' });
  assert.equal(await page.locator('#theme2d .theme-tile').count(), 12);
  assert.equal(await page.getAttribute('#theme2d [data-theme=green]', 'aria-checked'), 'true');
  await page.click('#theme2d [data-theme=neon]');
  assert.equal(await page.getAttribute('#theme2d [data-theme=neon]', 'aria-checked'), 'true');
  assert.equal(await page.getAttribute('.b2', 'data-theme'), 'neon');
  assert.notEqual(await pieceSrc(), before, 'pieces change with the theme');
  // The frame sits outside the squares: a click on a square still lands on that square.
  const field = await page.locator('.b2-field').boundingBox();
  const board = await page.locator('.b2').boundingBox();
  assert.ok(field.x > board.x && field.width < board.width);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('arab-chess:theme2d'))), 'neon');
  await page.reload();
  await page.waitForFunction(() => window.__arabChess);
  assert.equal(await page.getAttribute('.b2', 'data-theme'), 'neon');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('2D board themes: tap-to-move lands on the right squares inside a framed board', { timeout: 60000 }, async () => {
  const { page, errors } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.evaluate(() => localStorage.setItem('arab-chess:theme2d', JSON.stringify('runes')));
  await page.reload();
  await page.waitForFunction(() => window.__arabChess);
  await page.evaluate(() => window.__arabChess.startGame({ mode: 'local', humanColor: 'w', level: 1, tc: 'none', manualClock: false }));
  await page.waitForFunction(() => window.__arabChess.session && document.body.classList.contains('in-game'));
  const f = await page.locator('.b2-field').boundingBox();
  const s = f.width / 8;
  const at = (file, rank) => ({ x: f.x + (file + 0.5) * s, y: f.y + (7.5 - rank) * s });
  await page.mouse.click(at(4, 1).x, at(4, 1).y); // e2
  await page.mouse.click(at(4, 3).x, at(4, 3).y); // e4
  await page.waitForFunction(() => window.__arabChess.session.game.history().length === 1);
  assert.deepEqual(await page.evaluate(() => window.__arabChess.session.game.history()), ['e4']);
  assert.deepEqual(errors, []);
  await page.context().close();
});
