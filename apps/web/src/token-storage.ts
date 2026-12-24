/**
 * Where sign-in tokens live in the browser: `sessionStorage`, not `localStorage`.
 *
 * A token in sessionStorage dies with the tab instead of surviving on the device
 * indefinitely, and other tabs opened later do not inherit it. That narrows the
 * exposure; it does not remove it — any XSS running in this tab can still read
 * sessionStorage. The full fix is an HttpOnly-cookie proxy so tokens never reach
 * page JavaScript at all; until that exists, this is the honest halfway step.
 *
 * Older builds kept these values in localStorage. On first read after the change
 * the old copy is migrated into sessionStorage (so nobody is signed out by the
 * upgrade itself) and the localStorage copy is deleted either way.
 */

export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

/** Storage keys for the session-scoped values (the Lichess profile rides with its token). */
export const SESSION_KEYS = {
  auth: 'arab-chess:auth',
  lichessToken: 'arab-chess:lichess-token',
  lichessUser: 'arab-chess:lichess-user',
  serverToken: 'arab-chess:server-token',
} as const;

function browserStorage(name: 'sessionStorage' | 'localStorage'): KeyValue | null {
  try { return globalThis[name] ?? null; } catch { return null; }
}

/** The tab-scoped store tokens belong in now. */
export const sessionStore = (): KeyValue | null => browserStorage('sessionStorage');
/** The persistent store older builds used; read once for migration, then cleared. */
export const legacyStore = (): KeyValue | null => browserStorage('localStorage');

function safeGet(kv: KeyValue | null, key: string): string | null {
  try { return kv?.getItem(key) ?? null; } catch { return null; }
}
function safeSet(kv: KeyValue | null, key: string, value: string): void {
  try { kv?.setItem(key, value); } catch { /* storage blocked: the value lives in memory for this tab */ }
}
function safeRemove(kv: KeyValue | null, key: string): void {
  try { kv?.removeItem(key); } catch { /* ignore */ }
}

/**
 * Read `key` from the session store, migrating a legacy localStorage copy into it
 * (and deleting that copy) when the session store has none. A stale legacy copy is
 * deleted even when the session store already holds a value. When sessionStorage
 * is unavailable the legacy value is still returned for this page load, but its
 * persistent copy is removed all the same.
 */
export function migrateValue(
  key: string,
  session: KeyValue | null = sessionStore(),
  legacy: KeyValue | null = legacyStore(),
): string | null {
  const current = safeGet(session, key);
  if (!legacy || legacy === session) return current;
  const old = safeGet(legacy, key);
  if (old == null) return current;
  safeRemove(legacy, key);
  if (current != null) return current;
  safeSet(session, key, old);
  return old;
}

/** Store a token in the session store and make sure no legacy copy survives. */
export function writeValue(
  key: string,
  value: string,
  session: KeyValue | null = sessionStore(),
  legacy: KeyValue | null = legacyStore(),
): void {
  safeSet(session, key, value);
  if (legacy && legacy !== session) safeRemove(legacy, key);
}

/** Remove a token from both stores (sign-out, expiry, a refused token). */
export function clearValue(
  key: string,
  session: KeyValue | null = sessionStore(),
  legacy: KeyValue | null = legacyStore(),
): void {
  safeRemove(session, key);
  if (legacy && legacy !== session) safeRemove(legacy, key);
}

/**
 * Migrate every session-scoped value at app startup, so legacy localStorage copies are
 * deleted on the first visit after the change even if the player never opens the part of
 * the app that would have read that token.
 */
export function migrateSessionTokens(
  session: KeyValue | null = sessionStore(),
  legacy: KeyValue | null = legacyStore(),
): void {
  for (const key of Object.values(SESSION_KEYS)) migrateValue(key, session, legacy);
}
