import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClientMessage, validTimeControl } from './index.ts';

test('valid messages pass, extra fields are dropped', () => {
  assert.deepEqual(parseClientMessage('{"t":"move","gameId":"abcd1234","uci":"e2e4","ply":0,"evil":1}'), { t: 'move', gameId: 'abcd1234', uci: 'e2e4', ply: 0 });
  assert.deepEqual(parseClientMessage({ t: 'seek', tc: { initialMs: 180000, incrementMs: 2000 } }), { t: 'seek', tc: { initialMs: 180000, incrementMs: 2000 }, rated: true });
  assert.deepEqual(parseClientMessage({ t: 'hello', v: 2, name: '  خليل ' }), { t: 'hello', v: 2, name: 'خليل' });
  assert.equal(parseClientMessage({ t: 'create-invite', tc: { initialMs: 300000, incrementMs: 0 }, color: 'x' })?.t, 'create-invite');
});

test('malformed messages are rejected', () => {
  for (const bad of ['nope', '{}', '[]', { t: 'move', gameId: 'abcd1234', uci: 'e2e9', ply: 0 }, { t: 'move', gameId: '../x', uci: 'e2e4', ply: 0 },
    { t: 'move', gameId: 'abcd1234', uci: 'e2e4', ply: -1 }, { t: 'seek', tc: { initialMs: 1, incrementMs: 0 } }, { t: 'unknown' }, 'x'.repeat(5000)]) {
    assert.equal(parseClientMessage(bad), null, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(validTimeControl({ initialMs: 60000, incrementMs: 999999 }), null);
});
