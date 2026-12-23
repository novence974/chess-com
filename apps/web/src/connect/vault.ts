/**
 * Owner vault for the /connect page: the Lichess bot token and settings are
 * encrypted on this device only. Key = PBKDF2-HMAC-SHA256 (310k rounds) from
 * the owner's password; cipher = AES-256-GCM (WebCrypto). Nothing is sent to
 * any server and nothing secret is stored in plain text.
 */
export interface VaultData {
  token: string; acceptRated: boolean; limit: number; inc: number;
  /** Auto-challenge online bots on start (default on when absent). */
  autoMatch?: boolean;
}
interface Stored { v: 1; salt: string; iv: string; data: string }

const b64 = (buf: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 310_000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealVault(password: string, data: VaultData): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key,
    new TextEncoder().encode(JSON.stringify(data)));
  const stored: Stored = { v: 1, salt: b64(salt), iv: b64(iv), data: b64(cipher) };
  return JSON.stringify(stored);
}

/** Throws on a wrong password (AES-GCM authentication fails). */
export async function openVault(password: string, raw: string): Promise<VaultData> {
  const stored = JSON.parse(raw) as Stored;
  if (stored.v !== 1) throw new Error('vault version');
  const key = await deriveKey(password, unb64(stored.salt));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(stored.iv) as BufferSource }, key, unb64(stored.data) as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain)) as VaultData;
}
