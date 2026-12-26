import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealVault, openVault } from './vault.ts';
import {
  shouldAccept, canAccept, sideToMove, movetimeMs, speedFor, parseOnlineBots, rankBots,
  declineText, cancelText, matchFormats, materialBalance, parseEngineScore,
  CHALLENGE_GAP_MS, challengeWaitMs, rateLimitCooldownMs, isRateLimitError,
  OWNER_LIMIT_SEC, OWNER_INC_SEC, ACCEPT_WAIT_MS, SEARCH_EVERY_MS, BOT_GREETING, challengeText,
  TAB_LEASE_TTL_MS, TAB_LEASE_HEARTBEAT_MS, tabLeaseFresh, DECLINE_EXCLUDE_MS,
} from './bot.ts';

test('vault seals and opens only with the owner password', async () => {
  const data = { token: 'lip_test', acceptRated: false, limit: 180, inc: 2 };
  const raw = await sealVault('owner-password-1', data);
  assert.ok(!raw.includes('lip_test'), 'token must not be stored in plain text');
  assert.deepEqual(await openVault('owner-password-1', raw), data);
  await assert.rejects(openVault('wrong-password', raw));
});

test('challenge policy: standard, every speed, rated and casual', () => {
  const base = { id: 'x', variant: { key: 'standard' }, speed: 'blitz', timeControl: { type: 'clock', limit: 180 }, challenger: { rating: 3400 } };
  assert.equal(shouldAccept(base), true);
  assert.equal(shouldAccept({ ...base, rated: true }), true);
  assert.equal(shouldAccept({ ...base, speed: 'bullet', timeControl: { type: 'clock', limit: 60 } }), true);
  assert.equal(shouldAccept({ ...base, speed: 'classical', timeControl: { type: 'clock', limit: 1800 } }), true);
  assert.equal(shouldAccept({ ...base, speed: 'correspondence', timeControl: { type: 'correspondence' } }), true);
  assert.equal(shouldAccept({ ...base, variant: { key: 'chess960' } }), false);
  assert.equal(shouldAccept({ ...base, variant: { key: 'crazyhouse' } }), false);
  assert.equal(shouldAccept({ ...base, speed: 'ultraBullet' }), false);
  assert.equal(shouldAccept({ ...base, timeControl: { type: 'clock', limit: 15 } }), false);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 2599 } }), true);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 3801 } }), true);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 2600 } }), true);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 3800 } }), true);
  assert.equal(canAccept(base, false), true);
  assert.equal(canAccept(base, true), false, 'no second game while playing');
});

test('auto-matchmaking: blitz 3+2 first, then bullet, every speed covered', () => {
  const fmts = matchFormats(60, 0);
  assert.equal(fmts[0]!.label, '3+2');
  assert.equal(fmts[1]!.label, '1+0');
  assert.deepEqual(fmts.map((f) => f.speed),
    ['blitz', 'bullet', 'rapid', 'classical', 'correspondence']);
  assert.equal(speedFor(60, 0), 'bullet');
  assert.equal(speedFor(180, 2), 'blitz');
  assert.equal(speedFor(600, 5), 'rapid');
  assert.equal(speedFor(1800, 10), 'classical');
});

test('online bots parse and rank all bots, strongest first', () => {
  const nd = [
    JSON.stringify({ username: 'chessarab-bot', perfs: { blitz: { rating: 3500, games: 144 } } }),
    JSON.stringify({ username: 'LowBot', perfs: { blitz: { rating: 2599, games: 9 } } }),
    JSON.stringify({ username: 'MinBot', perfs: { blitz: { rating: 2600, games: 9 } } }),
    JSON.stringify({ username: 'MaxBot', perfs: { blitz: { rating: 3800, games: 9 } } }),
    JSON.stringify({ username: 'OverBot', perfs: { blitz: { rating: 3801, games: 9 } } }),
    JSON.stringify({ username: 'TriedBot', perfs: { blitz: { rating: 3700, games: 9 } } }),
    JSON.stringify({ username: 'LeelaKnightOdds', perfs: { blitz: { rating: 3630, games: 0, prov: true } } }),
    JSON.stringify({ username: 'ProvBot', perfs: { blitz: { rating: 2400, games: 3, prov: true } } }),
    JSON.stringify({ username: 'BelowBot', perfs: { blitz: { rating: 2481, games: 50 } } }),
    JSON.stringify({ username: 'EqualBot', perfs: { blitz: { rating: 2482, games: 50 } } }),
    'not json',
  ].join('\n');
  const bots = parseOnlineBots(nd, 'blitz');
  assert.equal(bots.length, 10);
  const ranked = rankBots(bots, 'chessarab-bot', 2482, new Set(['triedbot']), new Set(), () => 0.999);
  // Random opponent from our level to +200 only (owner 2026-12-26):
  // BelowBot (2481) under us and MaxBot/OverBot above +200 excluded,
  // EqualBot (2482) exactly our level included.
  assert.deepEqual(ranked.map((b) => b.username), ['LowBot', 'MinBot', 'EqualBot']);
  assert.ok(ranked.every((b) => b.rating >= 2482 && b.rating <= 2682), 'opponents within our level..+200');
  assert.ok(!ranked.some((b) => b.username === 'LeelaKnightOdds'));
  assert.match(challengeText({ id: 'x', rated: true, variant: { key: 'standard' }, speed: 'bullet',
    timeControl: { type: 'clock', limit: 60 }, challenger: { name: 'SomeBot', rating: 2500 } }),
    /SomeBot \(2500\).*مصنّفة/);
});

test('decline and cancel reasons are explained in Arabic', () => {
  const declined = declineText({ challenge: {
    destUser: { name: 'SomeBot' }, declineReasonKey: 'rated',
    declineReason: 'This is not the right time for me, please ask again later.',
  } });
  assert.match(declined, /SomeBot/);
  assert.match(declined, /مصنّفة/);
  assert.match(cancelText({ challenge: { destUser: { name: 'SomeBot' } } }), /SomeBot/);
});

test('side to move and movetime stay sane', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(sideToMove(start, ''), 'white');
  assert.equal(sideToMove(start, 'e2e4'), 'black');
  assert.equal(sideToMove(start, 'e2e4 e7e5'), 'white');
  assert.ok(movetimeMs(180_000, 2000) <= 200);
  assert.ok(movetimeMs(3_000, 0) <= 200);
  assert.ok(movetimeMs(300, 0) < 200);
  assert.equal(movetimeMs(0, 0), 50);
  assert.ok(movetimeMs(4_000, 0) <= 50, 'short clock thinks fast');
  assert.ok(movetimeMs(60_000, 0) <= 200);
});

test('live chart helpers: material balance and engine score parsing', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(materialBalance(start, 'white'), 0);
  // White up a queen after Qxh5-style capture: black queen gone.
  const upQueen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(materialBalance(upQueen, 'white'), 9);
  assert.equal(materialBalance(upQueen, 'black'), -9);
  assert.equal(parseEngineScore('info depth 18 score cp 145 pv e2e4'), 145);
  assert.equal(parseEngineScore('info depth 18 score cp -60 pv e7e5'), -60);
  assert.equal(parseEngineScore('info depth 20 score mate 3 pv d1h5'), 10_000);
  assert.equal(parseEngineScore('info depth 20 score mate -2 pv d8h4'), -10_000);
  assert.equal(parseEngineScore('bestmove e2e4'), null);
});

test('challenge pacing follows Lichess rate-limit guidance', () => {
  // More than a minute between outgoing challenges, AI included.
  assert.ok(CHALLENGE_GAP_MS > 60_000);
  const t0 = 1_000_000;
  assert.equal(challengeWaitMs(t0, 0, 0), 0);
  assert.equal(challengeWaitMs(t0 + 30_000, t0, 0), CHALLENGE_GAP_MS - 30_000);
  assert.equal(challengeWaitMs(t0 + CHALLENGE_GAP_MS, t0, 0), 0);
  // A 429 cooldown blocks everything until it ends, however old the gap is.
  assert.equal(challengeWaitMs(t0, 0, t0 + 120_000), 120_000);
  // Exponential cooldown: 2, 4, 8, 16 minutes, capped at 30.
  assert.equal(rateLimitCooldownMs(1), 2 * 60_000);
  assert.equal(rateLimitCooldownMs(2), 4 * 60_000);
  assert.equal(rateLimitCooldownMs(3), 8 * 60_000);
  assert.equal(rateLimitCooldownMs(4), 16 * 60_000);
  assert.equal(rateLimitCooldownMs(5), 30 * 60_000);
  assert.equal(rateLimitCooldownMs(99), 30 * 60_000);
  assert.equal(isRateLimitError(new Error('/api/challenge/ai → 429 {}')), true);
  assert.equal(isRateLimitError(new Error('/api/challenge/ai → 400 {}')), false);
});

test('owner clock and search rhythm', () => {
  assert.equal(OWNER_LIMIT_SEC, 60);
  assert.equal(OWNER_INC_SEC, 0);
  assert.equal(ACCEPT_WAIT_MS, 20_000);
  assert.equal(SEARCH_EVERY_MS, 10_000);
  assert.ok(CHALLENGE_GAP_MS > 60_000, 'outgoing gap still respects Lichess');
  assert.match(BOT_GREETING, /Hello! I am Northna/);
});

test('tab/24-7 exchange lock lease', () => {
  assert.ok(TAB_LEASE_HEARTBEAT_MS < TAB_LEASE_TTL_MS, 'heartbeat renews before expiry');
  assert.equal(tabLeaseFresh(1_045_000, 1_000_000), true);
  assert.equal(tabLeaseFresh(1_000_000, 1_000_000), false, 'expired lease frees the 24/7 bot');
});

test('known acceptors get priority; decliners rest a day', () => {
  const bots = [
    { username: 'NearBot', rating: 2500, games: 50 },
    { username: 'FarFriend', rating: 3200, games: 50 },
    { username: 'NearFriend', rating: 2600, games: 50 },
    { username: 'WeakFriend', rating: 2400, games: 50 },
  ];
  const ranked = rankBots(bots, 'chessarab-bot', 2473, new Set(),
    new Set(['farfriend', 'weakfriend', 'nearfriend']), () => 0.999);
  assert.equal(ranked[0]!.username, 'NearFriend');
  assert.ok(!ranked.some((b) => b.username === 'FarFriend'),
    'known acceptor above +200 is never challenged');
  assert.ok(!ranked.some((b) => b.username === 'WeakFriend'),
    'known acceptor below our rating is still never challenged');
  assert.equal(DECLINE_EXCLUDE_MS, 24 * 60 * 60_000);
});
