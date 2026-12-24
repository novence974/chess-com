import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LichessClient } from './lichess.ts';
import type { KeyValue } from '../token-storage.ts';

class Mem implements KeyValue {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

test('a legacy localStorage Lichess session migrates to sessionStorage on startup', () => {
  const session = new Mem(); const legacy = new Mem();
  legacy.setItem('arab-chess:lichess-token', 'tok');
  legacy.setItem('arab-chess:lichess-user', JSON.stringify({ id: 'u', username: 'Sara' }));
  const client = new LichessClient({ storage: session, legacyStorage: legacy });
  assert.equal(client.loggedIn, true);
  assert.equal(client.user?.username, 'Sara');
  assert.equal(session.getItem('arab-chess:lichess-token'), 'tok');
  assert.equal(legacy.getItem('arab-chess:lichess-token'), null);
  assert.equal(legacy.getItem('arab-chess:lichess-user'), null);
});

test('a stored BOT session is dropped from both stores, never usable from the site', () => {
  const session = new Mem(); const legacy = new Mem();
  legacy.setItem('arab-chess:lichess-token', 'bot-tok');
  legacy.setItem('arab-chess:lichess-user', JSON.stringify({ id: 'b', username: 'some-bot', title: 'BOT' }));
  const client = new LichessClient({ storage: session, legacyStorage: legacy });
  assert.equal(client.loggedIn, false);
  assert.equal(session.getItem('arab-chess:lichess-token'), null);
  assert.equal(legacy.getItem('arab-chess:lichess-token'), null);
  assert.equal(session.getItem('arab-chess:lichess-user'), null);
  assert.equal(legacy.getItem('arab-chess:lichess-user'), null);
});
