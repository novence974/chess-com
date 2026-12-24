/**
 * Client side of the server session: Pages Functions gate /admin and
 * /connect by an HttpOnly cookie, so after any Supabase sign-in the tokens
 * are handed to /api/session (which validates them server-side). Before
 * accounts are activated — or on a plain static host with no Functions —
 * every call here degrades to "not configured" and the site keeps working
 * with its local records and the /connect owner-password lock.
 */
import type { SupabaseAuth } from './auth.ts';

export interface AccountConfig {
  configured: boolean;
  supabaseUrl?: string;
  anonKey?: string;
  google?: boolean;
}

export interface ServerSessionStatus {
  configured: boolean;
  signedIn: boolean;
  role: 'user' | 'admin' | null;
  email?: string | null;
}

const NOT_CONFIGURED: ServerSessionStatus = { configured: false, signedIn: false, role: null };

export async function fetchAccountConfig(http: typeof fetch = fetch): Promise<AccountConfig> {
  try {
    const r = await http('/api/auth/config', { headers: { accept: 'application/json' } });
    if (!r.ok) return { configured: false };
    const d = await r.json() as AccountConfig;
    return typeof d?.configured === 'boolean' ? d : { configured: false };
  } catch {
    return { configured: false };
  }
}

export async function fetchServerSession(http: typeof fetch = fetch): Promise<ServerSessionStatus> {
  try {
    const r = await http('/api/session', { headers: { accept: 'application/json' } });
    if (!r.ok) return NOT_CONFIGURED;
    const d = await r.json() as ServerSessionStatus;
    return typeof d?.configured === 'boolean' ? d : NOT_CONFIGURED;
  } catch {
    return NOT_CONFIGURED;
  }
}

/** Mirror the current Supabase session into HttpOnly cookies. False = not activated/unavailable. */
export async function establishServerSession(auth: SupabaseAuth, http: typeof fetch = fetch): Promise<boolean> {
  const s = auth.session;
  if (!s) return false;
  try {
    const r = await http('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ac-request': '1' },
      body: JSON.stringify({ access_token: s.accessToken, refresh_token: s.refreshToken }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

export async function clearServerSession(http: typeof fetch = fetch): Promise<void> {
  try {
    await http('/api/session', { method: 'DELETE', headers: { 'x-ac-request': '1' } });
  } catch { /* static host / offline: nothing to clear server-side */ }
}
