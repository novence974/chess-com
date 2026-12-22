/**
 * Optional account sync straight to Supabase (free, no card, no game server needed):
 * the signed-in user's games live in `player_records`, guarded by row-level security so
 * only the owner can read or write them (apps/server/db/player-records.sql).
 *
 * Nothing is sent before the user signs in and explicitly presses sync. Only the chosen
 * local person's games are uploaded; other people on a shared device stay on the device.
 */
import type { GameReport } from '@arab-chess/analysis';
import type { GameRecord } from '../profile/archive.ts';
import { isMine, planDownload } from './sync.ts';

export interface SupabaseSyncDeps {
  url: string;
  anonKey: string;
  /** Valid access token of the signed-in user. */
  token(): Promise<string | null>;
  allRecords(): Promise<GameRecord[]>;
  allReports(): Promise<GameReport[]>;
  saveRecord(r: GameRecord): Promise<void>;
  saveReport(r: GameReport): Promise<void>;
  fetch?: typeof fetch;
}

interface Row { game_id: string; ended_at: string; record: GameRecord; report: GameReport | null }

export async function syncWithSupabase(d: SupabaseSyncDeps, personKey: string): Promise<{ uploaded: number; downloaded: number }> {
  const token = await d.token();
  if (!token) throw new Error('signed-out');
  const http = d.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = `${d.url.replace(/\/+$/, '')}/rest/v1/player_records`;
  const headers = { apikey: d.anonKey, authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await http(`${base}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    if (!r.ok) throw new Error(`http-${r.status}`);
    return (r.status === 204 ? null : await r.json()) as T;
  };

  const [local, reportList, index] = await Promise.all([
    d.allRecords(), d.allReports(),
    call<{ game_id: string; report: unknown }[]>('?select=game_id,report'),
  ]);
  const reports = new Map(reportList.map((r) => [r.gameId, r]));
  const remote = new Map(index.map((x) => [x.game_id, !!x.report]));

  const up = local.filter((r) => isMine(r, personKey) && r.moves.length
    && (!remote.has(r.id) || (!remote.get(r.id) && reports.has(r.id))));
  for (let i = 0; i < up.length; i += 25) {
    const part = up.slice(i, i + 25);
    await call('', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(part.map((r) => ({
        game_id: r.id, ended_at: new Date(r.endedAt).toISOString(),
        record: r, report: reports.get(r.id) ?? null,
      }))),
    });
  }

  const down = planDownload(local, index.map((x) => ({ id: x.game_id, endedAt: 0, hasReport: !!x.report })));
  let downloaded = 0;
  for (let i = 0; i < down.length; i += 25) {
    const ids = down.slice(i, i + 25).map((id) => `"${id.replace(/"/g, '')}"`).join(',');
    const rows = await call<Row[]>(`?select=game_id,ended_at,record,report&game_id=in.(${ids})`);
    for (const row of rows) {
      if (!row.record || typeof row.record.id !== 'string' || !Array.isArray(row.record.moves)) continue;
      await d.saveRecord(row.record);
      if (row.report) await d.saveReport(row.report);
      downloaded++;
    }
  }
  return { uploaded: up.length, downloaded };
}
