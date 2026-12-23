import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealVault, openVault } from './vault.ts';
import {
  shouldAccept, canAccept, sideToMove, movetimeMs, speedFor, parseOnlineBots, rankBots,
  declineText, cancelText, matchFormats,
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
  assert.equal(shouldAccept({ ...base, challenger: { rating: 2599 } }), false);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 3801 } }), false);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 2600 } }), true);
  assert.equal(shouldAccept({ ...base, challenger: { rating: 3800 } }), true);
  assert.equal(canAccept(base, false), true);
  assert.equal(canAccept(base, true), false, 'no new game while a live game is running');
});

test('auto-matchmaking: formats cover every allowed speed, owner clock first', () => {
  const fmts = matchFormats(180, 2);
  assert.deepEqual(fmts.map((f) => f.speed),
    ['blitz', 'bullet', 'rapid', 'classical', 'correspondence']);
  assert.equal(speedFor(60, 0), 'bullet');
  assert.equal(speedFor(180, 2), 'blitz');
  assert.equal(speedFor(600, 5), 'rapid');
  assert.equal(speedFor(1800, 10), 'classical');
});

test('online bots parse and rank only 2600-3800, strongest first', () => {
  const nd = [
    JSON.stringify({ username: 'chessarab-bot', perfs: { blitz: { rating: 3500, games: 144 } } }),
    JSON.stringify({ username: 'LowBot', perfs: { blitz: { rating: 2599, games: 9 } } }),
    JSON.stringify({ username: 'MinBot', perfs: { blitz: { rating: 2600, games: 9 } } }),
    JSON.stringify({ username: 'MaxBot', perfs: { blitz: { rating: 3800, games: 9 } } }),
    JSON.stringify({ username: 'OverBot', perfs: { blitz: { rating: 3801, games: 9 } } }),
    JSON.stringify({ username: 'TriedBot', perfs: { blitz: { rating: 3700, games: 9 } } }),
    'not json',
  ].join('\n');
  const bots = parseOnlineBots(nd, 'blitz');
  assert.equal(bots.length, 6);
  const ranked = rankBots(bots, 'chessarab-bot', 2482, new Set(['triedbot']));
  assert.deepEqual(ranked.map((b) => b.username), ['MaxBot', 'MinBot']);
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
  assert.equal(movetimeMs(0, 0), 200);
});
