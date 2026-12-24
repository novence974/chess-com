/**
 * GET /api/admin/overview — data for the admin page.
 * The middleware already refused non-admins; this re-verifies (defence in
 * depth) and queries PostgREST AS the admin user, so RLS admin policies are
 * what expose all rows. No service_role key exists in this deployment.
 */
import {
  clientKey, json, rateLimit, restAsUser, verifySession, type Env,
} from '../../_lib/guard.ts';

interface Ctx { request: Request; env: Env }

const clampLimit = (raw: string | null): number => {
  const n = Number(raw ?? 50);
  return Number.isFinite(n) ? Math.max(1, Math.min(200, Math.floor(n))) : 50;
};

export async function onRequestGet(ctx: Ctx): Promise<Response> {
  if (!rateLimit(clientKey(ctx.request, 'admin-overview'), 60, 60_000)) {
    return json({ error: 'rate-limited' }, 429);
  }
  const s = await verifySession(ctx.env, ctx.request.headers.get('cookie'));
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (s.role !== 'admin') return json({ error: 'forbidden' }, 403);

  const limit = clampLimit(new URL(ctx.request.url).searchParams.get('limit'));
  const [profiles, records, games, mistakes] = await Promise.all([
    restAsUser(ctx.env, s.accessToken,
      `/rest/v1/profiles?select=id,email,display_name,role,created_at&order=created_at.desc&limit=${limit}`),
    restAsUser(ctx.env, s.accessToken,
      `/rest/v1/player_records?select=owner,game_id,ended_at,updated_at&order=ended_at.desc&limit=${limit}`),
    restAsUser(ctx.env, s.accessToken,
      `/rest/v1/account_games?select=owner,game_id,ended_at,result,opponent,source&order=ended_at.desc&limit=${limit}`),
    restAsUser(ctx.env, s.accessToken,
      `/rest/v1/mistakes?select=owner,mistake_id,game_id,box,seen,due_at&order=due_at.asc&limit=${limit}`),
  ]);

  const rows = (r: { ok: boolean; data: any }) => (r.ok && Array.isArray(r.data) ? r.data : []);
  return json({
    me: { email: s.user.email ?? null, role: s.role },
    profiles: rows(profiles),
    playerRecords: rows(records),
    games: rows(games),
    mistakes: rows(mistakes),
    partial: !(profiles.ok && records.ok && games.ok && mistakes.ok),
  }, 200, s.setCookies);
}
