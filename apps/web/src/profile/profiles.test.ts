import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocked, migrateProfiles, newProfile, profileGames, validPin, verifyPin, withPin, withoutPin } from './profiles.ts';
import type { GameRecord } from './archive.ts';

const game = (id: string, w: string, b: string, humans: ('w' | 'b')[]): GameRecord => ({
  id, names: { w, b }, humans, mode: 'ai', startFen: '', moves: ['e2e4'], sans: ['e4'],
  result: { score: '0-1', winner: 'b', reason: 'mate', reasonText: '' },
  startedAt: 1, endedAt: 2, tc: '', tcName: '', status: 'done',
});

test('migration keeps the existing «أنا» record and adds every other person', () => {
  const records = [game('1', 'أنا', 'محرك العرب', ['w']), game('2', 'سارة', 'محرك العرب', ['w'])];
  const profiles = migrateProfiles(records, [], 100);
  assert.deepEqual(profiles.map((p) => p.name).sort(), ['أنا', 'سارة']);
  // Idempotent: migrating again adds nobody and keeps PINs.
  assert.equal(migrateProfiles(records, profiles, 200).length, 2);
});

test('isolation: each person sees only their own games', () => {
  const records = [
    game('mine', 'أنا', 'محرك العرب', ['w']),
    game('hers', 'سارة', 'محرك العرب', ['w']),
    game('both', 'أنا', 'سارة', ['w', 'b']),
  ];
  assert.deepEqual(profileGames(records, 'أنا').map((g) => g.id), ['mine', 'both']);
  assert.deepEqual(profileGames(records, 'سارة').map((g) => g.id), ['hers', 'both']);
  assert.deepEqual(profileGames(records, 'خالد'), []);
});

test('PIN is stored hashed, verifies only the right PIN, and locks the profile', async () => {
  const p = newProfile('أنا')!;
  const locked = await withPin(p, '1234');
  assert.ok(locked.pinHash && locked.pinSalt);
  assert.notEqual(locked.pinHash, '1234');
  assert.ok(!JSON.stringify(locked).includes('"1234"'));
  assert.equal(await verifyPin(locked, '1234'), true);
  assert.equal(await verifyPin(locked, '9999'), false);
  assert.equal(isLocked(locked, new Set()), true);
  assert.equal(isLocked(locked, new Set([locked.key])), false);
  assert.equal(isLocked(withoutPin(locked), new Set()), false);
  assert.equal(validPin('123'), false);
  assert.equal(validPin('1234'), true);
});
