import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SESSION_KEYS, clearValue, migrateSessionTokens, migrateValue, writeValue, type KeyValue } from './token-storage.ts';

class Mem implements KeyValue {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

test('a legacy localStorage token migrates to sessionStorage and the old copy is deleted', () => {
  const session = new Mem(); const legacy = new Mem();
  legacy.setItem('k', 'old-token');
  assert.equal(migrateValue('k', session, legacy), 'old-token');
  assert.equal(session.getItem('k'), 'old-token');
  assert.equal(legacy.getItem('k'), null);
  // A second read (reload in the same tab) finds it in the session store.
  assert.equal(migrateValue('k', session, legacy), 'old-token');
});

test('the session value wins and a stale legacy copy is still deleted', () => {
  const session = new Mem(); const legacy = new Mem();
  session.setItem('k', 'current'); legacy.setItem('k', 'stale');
  assert.equal(migrateValue('k', session, legacy), 'current');
  assert.equal(session.getItem('k'), 'current');
  assert.equal(legacy.getItem('k'), null);
});

test('nothing stored anywhere reads as null; writes and clears touch both stores', () => {
  const session = new Mem(); const legacy = new Mem();
  assert.equal(migrateValue('k', session, legacy), null);
  legacy.setItem('k', 'stale');
  writeValue('k', 'fresh', session, legacy);
  assert.equal(session.getItem('k'), 'fresh');
  assert.equal(legacy.getItem('k'), null);
  legacy.setItem('k', 'stale-again');
  clearValue('k', session, legacy);
  assert.equal(session.getItem('k'), null);
  assert.equal(legacy.getItem('k'), null);
});

test('blocked or missing session storage never throws and still removes the legacy copy', () => {
  const legacy = new Mem();
  legacy.setItem('k', 'old-token');
  assert.equal(migrateValue('k', null, legacy), 'old-token');
  assert.equal(legacy.getItem('k'), null);
  const blocked: KeyValue = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.equal(migrateValue('k', blocked, blocked), null);
  writeValue('k', 'v', blocked, null);
  clearValue('k', blocked, null);
});

test('startup migration moves every token key and leaves no legacy copy behind', () => {
  const session = new Mem(); const legacy = new Mem();
  for (const key of Object.values(SESSION_KEYS)) legacy.setItem(key, `v:${key}`);
  legacy.setItem('arab-chess:language', '"ar"');
  migrateSessionTokens(session, legacy);
  for (const key of Object.values(SESSION_KEYS)) {
    assert.equal(session.getItem(key), `v:${key}`);
    assert.equal(legacy.getItem(key), null);
  }
  assert.equal(legacy.getItem('arab-chess:language'), '"ar"', 'non-token settings stay put');
});
