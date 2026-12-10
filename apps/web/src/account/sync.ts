/**
 * Moves a player's history between this device and their account (stage B): the games they
 * played here (with their analysis reports) and their mistake-memory cards. Both directions:
 * what the device has and the account lacks is uploaded; what the account has and the device
 * lacks is downloaded, so a second device starts with the whole history.
 *
 * Only games where the chosen player is one of the humans are uploaded: a shared device may hold
 * other people's games, and those stay on the device. A game imported from Lichess or Chess.com
 * goes up only once the player has proved that the outside account is theirs (the server checks
 * this again and refuses the rest); until then it stays on the device.
 *
 * Sync only adds: nothing is deleted on either side, a game already in the account is sent again
 * only to add its report, and the server never replaces a report with nothing.
 */
import type { GameReport } from '@arab-chess/analysis';
import type { MistakeCard } from '@arab-chess/coach';
import type { GameRecord } from '../profile/archive.ts';

export interface IndexEntry { id: string; endedAt: number; hasReport: boolean }
export interface RemoteItem { id: string; endedAt: number; record: GameRecord; report?: GameReport }

/** Normalised player key (same rule as the archive's). */
const keyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export function isMine(r: GameRecord, playerKey: string): boolean {
  return r.humans.some((c) => keyOf(r.names[c]) === playerKey);
}

/** `site:username` (lowercase) of an imported game's outside account; null for games played here. */
export const sourceKey = (r: GameRecord): string | null => r.source ? `${r.source.site}:${r.source.username.toLowerCase()}` : null;

/** Imported games whose outside account the player has not proved yet. */
export function unverifiedImports(local: GameRecord[], playerKey: string, verified: Set<string>): GameRecord[] {
  return local.filter((r) => isMine(r, playerKey) && r.source && !verified.has(sourceKey(r)!));
}

/** Which of the player's local games to upload: missing remotely, or now analysed and not there. */
export function planUpload(local: GameRecord[], reports: Map<string, GameReport>, playerKey: string, remote: IndexEntry[], verified: Set<string> = new Set()): GameRecord[] {
  const have = new Map(remote.map((x) => [x.id, x]));
  return local.filter((r) => {
    if (!isMine(r, playerKey) || !r.moves.length) return false;
    if (r.source && !verified.has(sourceKey(r)!)) return false;
    const x = have.get(r.id);
    return !x || (!x.hasReport && reports.has(r.id));
  });
}

/** Which remote games this device lacks. */
export function planDownload(local: GameRecord[], remote: IndexEntry[]): string[] {
  const ids = new Set(local.map((r) => r.id));
  return remote.filter((x) => !ids.has(x.id)).map((x) => x.id);
}

/** The more-practised copy of a card wins (more reviews; then the later due date). */
function better(a: MistakeCard, b: MistakeCard): MistakeCard {
  if (a.seen !== b.seen) return a.seen > b.seen ? a : b;
  return a.due >= b.due ? a : b;
}

/** Union of device and account cards; and which of the result the account must receive. */
export function mergeCards(local: MistakeCard[], remote: MistakeCard[]): { merged: MistakeCard[]; upload: MistakeCard[] } {
  const r = new Map(remote.map((c) => [c.id, c]));
  const out = new Map<string, MistakeCard>();
  for (const c of remote) out.set(c.id, c);
  for (const c of local) { const o = out.get(c.id); out.set(c.id, o ? better(o, c) : c); }
  const merged = [...out.values()];
  const upload = merged.filter((c) => { const x = r.get(c.id); return !x || x !== c && (x.seen !== c.seen || x.due !== c.due || x.box !== c.box); });
  return { merged, upload };
}

/** Chunks of at most n (the server takes 100 games or 500 cards per request). */
export function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export interface SyncDeps {
  /** Calls our server with the signed-in player's token. */
  api: <T>(path: string, body?: unknown) => Promise<T>;
  allRecords(): Promise<GameRecord[]>;
  allReports(): Promise<GameReport[]>;
  saveRecord(r: GameRecord): Promise<void>;
  saveReport(r: GameReport): Promise<void>;
  loadCards(player: string): MistakeCard[];
  saveCards(player: string, cards: MistakeCard[]): void;
}

export interface ExternalAccount { site: 'lichess' | 'chesscom'; username: string; verifiedAt: number }

export interface SyncResult {
  uploaded: number; downloaded: number; cards: number;
  /** Imported games kept on this device until their outside account is proved. */
  unverified: number;
}

export async function syncAccount(d: SyncDeps, playerKey: string): Promise<SyncResult> {
  const [local, reportList, index, ext] = await Promise.all([
    d.allRecords(), d.allReports(), d.api<{ items: IndexEntry[] }>('/api/me/archive?index=1'),
    d.api<{ accounts: ExternalAccount[] }>('/api/me/external'),
  ]);
  const reports = new Map(reportList.map((r) => [r.gameId, r]));
  const verified = new Set(ext.accounts.map((a) => `${a.site}:${a.username.toLowerCase()}`));

  const up = planUpload(local, reports, playerKey, index.items, verified);
  let uploaded = 0;
  const refused = new Set<string>();
  for (const part of chunks(up, 25)) {
    const r = await d.api<{ saved?: number; rejected?: string[] }>('/api/me/archive', { items: part.map((r) => ({ id: r.id, endedAt: r.endedAt, record: r, ...(reports.has(r.id) ? { report: reports.get(r.id) } : {}) })) });
    for (const id of r?.rejected ?? []) refused.add(id);
    uploaded += part.length - (r?.rejected?.length ?? 0);
  }
  const unverified = unverifiedImports(local, playerKey, verified).length + refused.size;

  const down = planDownload(local, index.items);
  let downloaded = 0;
  for (const part of chunks(down, 25)) {
    const got = await d.api<{ items: RemoteItem[] }>(`/api/me/archive?ids=${part.map(encodeURIComponent).join(',')}`);
    for (const x of got.items) {
      if (!x.record || typeof x.record.id !== 'string' || !Array.isArray(x.record.moves)) continue;
      await d.saveRecord(x.record);
      if (x.report) await d.saveReport(x.report);
      downloaded++;
    }
  }

  const remoteCards = await d.api<{ cards: MistakeCard[] }>('/api/me/cards');
  const { merged, upload } = mergeCards(d.loadCards(playerKey), remoteCards.cards);
  for (const part of chunks(upload, 500)) await d.api('/api/me/cards', { cards: part.map((c) => ({ id: c.id, card: c })) });
  d.saveCards(playerKey, merged);

  return { uploaded, downloaded, cards: upload.length, unverified };
}
