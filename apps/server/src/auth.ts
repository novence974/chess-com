/**
 * Identity. Today: guest identities carried by an HMAC-signed token (no password, nothing
 * stored in the browser but the token). Next: Supabase Auth sessions, verified here and
 * mapped to the same user ids, so guest history can be claimed by an account.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const newId = (bytes = 9) => randomBytes(bytes).toString('base64url');

export function signToken(userId: string, secret: string): string {
  const mac = createHmac('sha256', secret).update(userId).digest('base64url');
  return `${userId}.${mac}`;
}

/** The user id inside a valid token, or null. */
export function verifyToken(token: string, secret: string): string | null {
  const i = token.lastIndexOf('.');
  if (i <= 0) return null;
  const id = token.slice(0, i), mac = Buffer.from(token.slice(i + 1));
  const want = Buffer.from(createHmac('sha256', secret).update(id).digest('base64url'));
  return mac.length === want.length && timingSafeEqual(mac, want) ? id : null;
}
