/** Environment parsing for the server entry point, kept testable. */

export const parseOrigins = (raw: string | undefined): string[] =>
  (raw ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Browser origins allowed to connect. In production ALLOWED_ORIGINS is required:
 * an empty list would silently accept every origin, so fail loudly instead,
 * exactly like a missing ARAB_SECRET.
 */
export function allowedOrigins(env: NodeJS.ProcessEnv): string[] {
  const origins = parseOrigins(env.ALLOWED_ORIGINS);
  if (env.NODE_ENV === 'production' && !origins.length) {
    throw new Error('ALLOWED_ORIGINS is required in production (comma-separated browser origins, e.g. https://arab-chess.pages.dev)');
  }
  return origins;
}
