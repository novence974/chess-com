import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { SupabaseVerifier } from './supabase-auth.ts';

const URL_ = 'https://proj.supabase.co';
const NOW = Date.UTC(2026, 11, 10, 12);
const b64 = (x: unknown) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const claims = (over: Record<string, unknown> = {}) => ({ sub: 'user-1', email: 'a@b.c', aud: 'authenticated', role: 'authenticated', iss: `${URL_}/auth/v1`, exp: NOW / 1000 + 3600, ...over });

export function hs256(payload: object, secret: string) {
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
function asym(alg: 'ES256' | 'RS256', kid: string, key: KeyObject, payload: object) {
  const data = `${b64({ alg, kid, typ: 'JWT' })}.${b64(payload)}`;
  const sig = alg === 'ES256' ? sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }) : sign('sha256', Buffer.from(data), key);
  return `${data}.${sig.toString('base64url')}`;
}

test('HS256 (legacy secret): valid, expired, wrong audience, wrong issuer, tampered', async () => {
  const v = new SupabaseVerifier({ url: URL_, jwtSecret: 's3cret', now: () => NOW });
  assert.deepEqual(await v.verify(hs256(claims(), 's3cret')), { sub: 'user-1', email: 'a@b.c' });
  assert.equal(await v.verify(hs256(claims({ exp: NOW / 1000 - 120 }), 's3cret')), null);
  assert.equal(await v.verify(hs256(claims({ aud: 'anon' }), 's3cret')), null);
  assert.equal(await v.verify(hs256(claims({ iss: 'https://evil.supabase.co/auth/v1' }), 's3cret')), null);
  assert.equal(await v.verify(hs256(claims(), 'other')), null);
  const [h, , s] = hs256(claims(), 's3cret').split('.');
  assert.equal(await v.verify(`${h}.${b64(claims({ sub: 'admin' }))}.${s}`), null);
  assert.equal(await v.verify('garbage'), null);
  // alg "none" is never accepted
  assert.equal(await v.verify(`${b64({ alg: 'none' })}.${b64(claims())}.`), null);
});

test('ES256 and RS256 signing keys from the JWKS, with key rotation', async () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec2 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  let keys = [{ ...ec.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256' }, { ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k2', alg: 'RS256' }];
  let fetches = 0;
  let clock = NOW;
  const v = new SupabaseVerifier({ url: URL_, now: () => clock, fetchJwks: async () => { fetches++; return { keys }; } });
  assert.equal((await v.verify(asym('ES256', 'k1', ec.privateKey, claims())))?.sub, 'user-1');
  assert.equal((await v.verify(asym('RS256', 'k2', rsa.privateKey, claims({ sub: 'user-2' }))))?.sub, 'user-2');
  assert.equal(fetches, 1, 'keys are cached');
  // Signed by a key that is not published: refused (and HS256 refused without a secret).
  assert.equal(await v.verify(asym('ES256', 'k1', ec2.privateKey, claims())), null);
  assert.equal(await v.verify(hs256(claims(), 'x')), null);
  // The project rotates to a new key: after a minute an unknown kid refreshes the JWKS.
  keys = [{ ...ec2.publicKey.export({ format: 'jwk' }), kid: 'k3', alg: 'ES256' }];
  clock += 61_000;
  assert.equal((await v.verify(asym('ES256', 'k3', ec2.privateKey, claims({ exp: clock / 1000 + 60 }))))?.sub, 'user-1');
});
