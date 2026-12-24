import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedGameServer, resolveGameServer } from './game-server.ts';

const FLY = 'wss://arab-chess-server.fly.dev/ws';
const RUN = 'wss://arab-chess-server-123456789012.europe-west1.run.app/ws';
const BUILD = 'ws://localhost:8787/ws';

test('only our Fly and Cloud Run addresses are allowed from a link or storage', () => {
  assert.equal(isAllowedGameServer(FLY), true);
  assert.equal(isAllowedGameServer(RUN), true);
  assert.equal(isAllowedGameServer('wss://arab-chess-server-1.europe-west1.run.app/ws'), true);
  for (const bad of [
    'wss://evil.example/ws',
    'ws://localhost:8787/ws',
    'wss://arab-chess-server.fly.dev.evil.example/ws',
    'wss://arab-chess-server.europe-west1.run.app/ws',
    'wss://arab-chess-server-abc.europe-west1.run.app/ws',
    'wss://arab-chess-server-123.europe-west2.run.app/ws',
    'wss://arab-chess-server-123.europe-west1.run.app/ws?x=1',
    'wss://arab-chess-server-123.europe-west1.run.app/other',
    'wss://user@arab-chess-server.fly.dev/ws',
    'wss://arab-chess-server.fly.dev:8443/ws',
    'https://arab-chess-server.fly.dev/ws',
    '', null, undefined, 42, {},
  ]) assert.equal(isAllowedGameServer(bad), false, String(bad));
});

test('an allowed ?server= is used and remembered; an empty one clears back to the build value', () => {
  assert.deepEqual(resolveGameServer(RUN, '', BUILD), { server: RUN, persist: RUN });
  assert.deepEqual(resolveGameServer(FLY, FLY, BUILD), { server: FLY, persist: undefined });
  assert.deepEqual(resolveGameServer('', RUN, BUILD), { server: BUILD, persist: null });
  assert.deepEqual(resolveGameServer('', '', undefined), { server: '', persist: undefined });
});

test('a refused ?server= is neither used nor stored, and a remembered allowed value still applies', () => {
  assert.deepEqual(resolveGameServer('wss://evil.example/ws', '', BUILD), { server: BUILD, persist: undefined });
  assert.deepEqual(resolveGameServer('wss://evil.example/ws', FLY, BUILD), { server: FLY, persist: undefined });
  assert.deepEqual(resolveGameServer('wss://evil.example/ws', 'wss://evil.example/ws', BUILD), { server: BUILD, persist: null });
});

test('a stored non-matching value is deleted and never used; the build value is trusted as-is', () => {
  assert.deepEqual(resolveGameServer(null, 'wss://evil.example/ws', BUILD), { server: BUILD, persist: null });
  assert.deepEqual(resolveGameServer(null, { tampered: true }, undefined), { server: '', persist: null });
  assert.deepEqual(resolveGameServer(null, '', BUILD), { server: BUILD, persist: undefined });
  assert.deepEqual(resolveGameServer(null, RUN, BUILD), { server: RUN, persist: undefined });
});
