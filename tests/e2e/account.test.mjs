/**
 * Accounts end to end (stage B): a real browser signs in with an emailed code against a stand-in
 * for Supabase Auth, the game server accepts the session, and the device's game history moves
 * into the account; a second device signing in receives it.
 * The site is built with the stand-in's address (VITE_SUPABASE_URL), into a temporary folder.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const WEB = 4185, API = 8796, AUTH = 8797;
const AUTH_URL = `http://localhost:${AUTH}`;
const SECRET = 'e2e-jwt-secret';
const SERVER = `ws://localhost:${API}/ws`;
const out = mkdtempSync(join(tmpdir(), 'arab-acct-'));
let web, api, gotrue, browser;

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const users = new Map(); // email → uuid
function jwt(email) {
  if (!users.has(email)) users.set(email, randomUUID());
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: users.get(email), email, aud: 'authenticated', role: 'authenticated', iss: `${AUTH_URL}/auth/v1`, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${data}.${createHmac('sha256', SECRET).update(data).digest('base64url')}`;
}
const sent = [];

async function waitUp(url) {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not come up`);
}

before(async () => {
  execFileSync(process.execPath, ['../../node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'], {
    cwd: 'apps/web', stdio: 'ignore', env: { ...process.env, VITE_SUPABASE_URL: AUTH_URL, VITE_SUPABASE_ANON_KEY: 'anon-e2e' },
  });
  // Stand-in for Supabase Auth: email codes are always 123456.
  gotrue = createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey, content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = body ? JSON.parse(body) : {};
      const reply = (code, x) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
      if (req.headers.apikey !== 'anon-e2e') return reply(401, { msg: 'no api key' });
      if (req.url === '/auth/v1/otp') { sent.push(j.email); return reply(200, {}); }
      if (req.url === '/auth/v1/verify') {
        if (j.token !== '123456') return reply(403, { error_code: 'otp_expired' });
        return reply(200, { access_token: jwt(j.email), refresh_token: `r-${j.email}`, expires_in: 3600, user: { id: users.get(j.email), email: j.email } });
      }
      if (req.url === '/auth/v1/logout') return reply(204, {});
      reply(404, {});
    });
  }).listen(AUTH);
  web = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(WEB), '--strictPort', '--outDir', out], { cwd: 'apps/web', stdio: 'ignore' });
  api = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/main.ts'], {
    cwd: 'apps/server', stdio: 'ignore',
    env: { ...process.env, PORT: String(API), SUPABASE_URL: AUTH_URL, SUPABASE_JWT_SECRET: SECRET, ...(process.env.E2E_DATABASE_URL ? { DATABASE_URL: process.env.E2E_DATABASE_URL } : {}) },
  });
  await Promise.all([waitUp(`http://localhost:${WEB}/`), waitUp(`http://localhost:${API}/health`)]);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); web?.kill(); api?.kill(); gotrue?.close(); rmSync(out, { recursive: true, force: true }); });

/** A game record as the app stores it after a game against the computer. */
const record = (id, me) => ({
  id, names: { w: me, b: 'محرك العرب · المستوى ٣' }, humans: ['w'], mode: 'ai', level: 3, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7'], sans: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'],
  result: { score: '1-0', winner: 'w', reason: 'checkmate', reasonText: 'كش مات' }, startedAt: 1, endedAt: 2, tc: 'none', tcName: 'بلا وقت', status: 'done',
});
const idb = (page, fn, arg) => page.evaluate(([src, a]) => new Promise((resolve, reject) => {
  const req = indexedDB.open('arab-chess-players', 2);
  req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' }).createIndex('endedAt', 'endedAt'); if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'gameId' }); };
  req.onsuccess = () => { const db = req.result; const t = db.transaction('games', 'readwrite'); const r = new Function('s', 'a', src)(t.objectStore('games'), a); t.oncomplete = () => { resolve(r?.result); db.close(); }; t.onerror = () => reject(t.error); };
}), [fn, arg]);

async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((n) => { if (!localStorage.getItem('arab-chess:nameMe')) localStorage.setItem('arab-chess:nameMe', JSON.stringify(n)); }, name);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${WEB}/?mode=2d&e2e=1&server=${encodeURIComponent(SERVER)}`);
  await page.waitForFunction(() => window.__arabChess);
  return { page, errors, ctx };
}

async function signIn(page, email) {
  await page.evaluate(() => document.querySelector('[data-go="account"]').click());
  await page.waitForSelector('#accountSheet:not([hidden])');
  await page.fill('#acctEmail', email);
  await page.click('#acctSend');
  await page.waitForSelector('#acctCodeRow:not([hidden])');
  await page.fill('#acctCode', '000000');
  await page.click('#acctVerify');
  await page.waitForFunction(() => /الرمز/.test(document.getElementById('acctMsg').textContent));
  await page.fill('#acctCode', '123456');
  await page.click('#acctVerify');
  await page.waitForSelector('#acctIn:not([hidden])');
}

test('sign in with an emailed code, history moves into the account, and reaches a second device', { timeout: 90000 }, async () => {
  const a = await device('خليل');
  assert.equal(await a.page.evaluate(() => document.querySelector('[data-go="account"]').hidden), false, 'the account entry is offered');
  await idb(a.page, 's.put(a[0]); s.put(a[1]); return s.count();', [record('local-1', 'خليل'), record('local-2', 'ضيف آخر')]);
  // Connect as a guest first (as a player who played online before signing up).
  await a.page.evaluate(() => document.getElementById('onlineBtn').click());
  await a.page.waitForFunction(() => /متصل/.test(document.getElementById('arabConn').textContent));
  const guestId = (await a.page.evaluate(() => localStorage.getItem('arab-chess:server-token'))).split('.')[0];

  await signIn(a.page, 'khalil@example.com');
  assert.deepEqual(sent, ['khalil@example.com']);
  assert.match(await a.page.textContent('#acctWho'), /khalil@example.com/);
  await a.page.waitForFunction(() => /تمت المزامنة|متزامن/.test(document.getElementById('acctMsg').textContent), null, { timeout: 15000 });

  // On the server: the guest became the account (same id), and only this player's game went up.
  const H = { authorization: `Bearer ${jwt('khalil@example.com')}` };
  const me = await fetch(`http://localhost:${API}/api/me`, { headers: H }).then((r) => r.json());
  assert.equal(me.id, guestId); assert.equal(me.kind, 'account');
  const arch = await fetch(`http://localhost:${API}/api/me/archive`, { headers: H }).then((r) => r.json());
  assert.deepEqual(arch.items.map((x) => x.id), ['local-1']);

  // A second device: signing in brings the game down.
  const b = await device('خليل');
  assert.equal(await idb(b.page, 'return s.count();'), 0);
  await signIn(b.page, 'khalil@example.com');
  await b.page.waitForFunction(() => /نُزّلت 1/.test(document.getElementById('acctMsg').textContent), null, { timeout: 15000 });
  assert.equal((await idb(b.page, 'return s.get("local-1");')).moves.length, 7);

  // Sign out: back to a guest; the device keeps its history.
  await b.page.click('#acctOutBtn');
  await b.page.waitForSelector('#acctOut:not([hidden])');
  assert.equal(await idb(b.page, 'return s.count();'), 1);
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.ctx.close(); await b.ctx.close();
});
