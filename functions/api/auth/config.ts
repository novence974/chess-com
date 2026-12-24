/**
 * GET /api/auth/config — public account configuration for the browser.
 * Only public values: project URL + anon/publishable key. When accounts are
 * not activated yet this says so, and the site keeps working locally.
 */
import { json, supabaseConfig, type Env } from '../../_lib/guard.ts';

interface Ctx { request: Request; env: Env }

export async function onRequestGet(ctx: Ctx): Promise<Response> {
  const cfg = supabaseConfig(ctx.env);
  if (!cfg) return json({ configured: false });
  return json({
    configured: true,
    supabaseUrl: cfg.url,
    anonKey: cfg.anonKey,
    google: ctx.env.AUTH_GOOGLE === '1',
  });
}
