import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedOrigins, parseOrigins } from './config.ts';

test('ALLOWED_ORIGINS is required in production', () => {
  assert.throws(() => allowedOrigins({ NODE_ENV: 'production' }), /ALLOWED_ORIGINS is required in production/);
  assert.throws(() => allowedOrigins({ NODE_ENV: 'production', ALLOWED_ORIGINS: ' , ' }), /ALLOWED_ORIGINS/);
  assert.deepEqual(
    allowedOrigins({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://arab-chess.pages.dev, https://example.com' }),
    ['https://arab-chess.pages.dev', 'https://example.com']);
});

test('development may run without ALLOWED_ORIGINS', () => {
  assert.deepEqual(allowedOrigins({}), []);
  assert.deepEqual(parseOrigins(undefined), []);
  assert.deepEqual(parseOrigins(' https://a.example ,, https://b.example '), ['https://a.example', 'https://b.example']);
});
