/**
 * GET /api/bot-status — public running state of the 24/7 bot Worker.
 *
 * The browser must not depend on fetching Lichess directly (visitors hit
 * Lichess 429 rate limits and the card then wrongly says "could not load"
 * while the bot is running). This same-origin proxy asks the Worker's
 * public /status endpoint server-side — it only ever reveals
 * running / waiting-secret, never any token or owner detail — and caches
 * briefly at the edge so visitors do not hammer the Worker either.
 */
import { json } from '../_lib/guard.ts';

const WORKER_STATUS = 'https://arab-bot-24h.mr-novence.workers.dev/status';

export async function onRequestGet(): Promise<Response> {
  try {
    const res = await fetch(WORKER_STATUS, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return json({ status: 'unknown' }, 502);
    const body = await res.json() as { status?: string };
    const status = body.status === 'running' || body.status === 'tab_active' ? 'running'
      : body.status === 'waiting-secret' || body.status === 'waiting_secret' ? 'waiting-secret'
      : 'unknown';
    const out = json({ status }, status === 'unknown' ? 502 : 200);
    out.headers.set('cache-control', 'public, max-age=30');
    return out;
  } catch {
    return json({ status: 'unknown' }, 502);
  }
}
