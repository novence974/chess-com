/**
 * Lichess bot token at rest: AES-256-GCM encrypted in D1 `settings`.
 * Key: BOT_TOKEN_KEY Pages secret when set; otherwise a random key generated
 * once and kept in a separate settings row (still never in the repo or UI).
 * The plaintext is only ever returned to a verified admin session.
 */
import type { Env } from './guard.ts';

export interface TokenEnv extends Env { BOT_TOKEN_KEY?: string }
const enc = new TextEncoder(); const dec = new TextDecoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function setting(env: TokenEnv, key: string): Promise<string | null> {
  const row = await env.DB!.prepare('SELECT value FROM settings WHERE key=?').bind(key).first<any>();
  return row ? String(row.value) : null;
}
async function putSetting(env: TokenEnv, key: string, value: string): Promise<void> {
  await env.DB!.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(key, value).run();
}
async function aesKey(env: TokenEnv): Promise<CryptoKey> {
  let raw = env.BOT_TOKEN_KEY ?? await setting(env, 'bot_token_key');
  if (!raw) {
    raw = b64(crypto.getRandomValues(new Uint8Array(32)));
    await putSetting(env, 'bot_token_key', raw);
  }
  const bytes = unb64(raw);
  if (bytes.length !== 32) throw new Error('bot token key must be 32 bytes base64');
  return crypto.subtle.importKey('raw', bytes as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptToken(env: TokenEnv, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await aesKey(env), enc.encode(token));
  return JSON.stringify({ v: 1, iv: b64(iv), data: b64(new Uint8Array(cipher)) });
}
export async function decryptToken(env: TokenEnv, raw: string): Promise<string> {
  const stored = JSON.parse(raw) as { iv: string; data: string };
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(stored.iv) as BufferSource }, await aesKey(env), unb64(stored.data) as BufferSource);
  return dec.decode(plain);
}
export async function storeBotToken(env: TokenEnv, token: string): Promise<void> {
  await putSetting(env, 'bot_token_enc', await encryptToken(env, token));
}
export async function readBotToken(env: TokenEnv): Promise<string | null> {
  const raw = await setting(env, 'bot_token_enc');
  return raw ? decryptToken(env, raw) : null;
}
export async function deleteBotToken(env: TokenEnv): Promise<void> {
  await env.DB!.prepare("DELETE FROM settings WHERE key='bot_token_enc'").run();
}
