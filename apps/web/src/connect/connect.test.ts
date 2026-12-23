import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealVault, openVault } from './vault.ts';
import { shouldAccept, sideToMove, movetimeMs } from './bot.ts';

test('vault seals and opens only with the owner password', async () => {
  const data = { token: 'lip_test', acceptRated: false, limit: 180, inc: 2 };
  const raw = await sealVault('owner-password-1', data);
  assert.ok(!raw.includes('lip_test'), 'token must not be stored in plain text');
  assert.deepEqual(await openVault('owner-password-1', raw), data);
  await assert.rejects(openVault('wrong-password', raw));
});

test('challenge policy: standard only, no ultra-bullet, rated by choice', () => {
  const base = { id: 'x', variant: { key: 'standard' }, speed: 'blitz', timeControl: { type: 'clock', limit: 180 } };
  assert.equal(shouldAccept(base, false), true);
  assert.equal(shouldAccept({ ...base, variant: { key: 'chess960' } }, true), false);
  assert.equal(shouldAccept({ ...base, speed: 'ultraBullet' }, true), false);
  assert.equal(shouldAccept({ ...base, rated: true }, false), false);
  assert.equal(shouldAccept({ ...base, rated: true }, true), true);
  assert.equal(shouldAccept({ ...base, timeControl: { type: 'clock', limit: 15 } }, true), false);
});

test('side to move and movetime stay sane', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(sideToMove(start, ''), 'white');
  assert.equal(sideToMove(start, 'e2e4'), 'black');
  assert.equal(sideToMove(start, 'e2e4 e7e5'), 'white');
  assert.ok(movetimeMs(180_000, 2000) <= 2500);
  assert.ok(movetimeMs(3_000, 0) < 3_000);
  assert.equal(movetimeMs(0, 0), 1000);
});
