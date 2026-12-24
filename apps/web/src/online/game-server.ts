/**
 * Which game-server address the page may be pointed at by a link (`?server=…`)
 * or by a value remembered from an earlier link.
 *
 * A crafted link must not be able to send a player's sign-in tokens (the guest
 * token and, when signed in, the account token in the WebSocket hello) to an
 * attacker's server, so link/stored values are accepted only for our own two
 * deployments. The build-time `VITE_GAME_SERVER` is set by whoever builds the
 * site and is trusted as-is, which is also how local development points at a
 * localhost server now that `?server=ws://localhost…` is refused.
 */

/** The only addresses a `?server=` link or a stored value may name. */
export function isAllowedGameServer(value: unknown): value is string {
  return typeof value === 'string' && (
    value === 'wss://arab-chess-server.fly.dev/ws'
    || /^wss:\/\/arab-chess-server-\d+\.europe-west1\.run\.app\/ws$/.test(value)
  );
}

export interface GameServerChoice {
  /** The address to use; '' when no server is offered. */
  server: string;
  /** What to persist as the remembered address, when it must change: a value to store, or null to delete. */
  persist: string | null | undefined;
}

/**
 * Resolve the game-server address from the `?server=` link value (null when the
 * link carries none, '' when it explicitly clears), the remembered value, and
 * the trusted build-time value. A non-matching link or remembered value is
 * never used; a non-matching remembered value is deleted so it cannot be
 * picked up again on a later visit.
 */
export function resolveGameServer(query: string | null, stored: unknown, build: string | undefined): GameServerChoice {
  const fallback = build || '';
  if (query != null && query !== '') {
    if (isAllowedGameServer(query)) return { server: query, persist: query === stored ? undefined : query };
    // Refuse the link's server; fall through to the remembered/build value below.
  } else if (query === '') {
    return { server: fallback, persist: stored ? null : undefined };
  }
  if (isAllowedGameServer(stored)) return { server: stored, persist: undefined };
  return { server: fallback, persist: stored ? null : undefined };
}
