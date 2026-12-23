/**
 * Player archive: every finished game, kept per player on this device (IndexedDB), with its full
 * details and, once reviewed, an analysis of every move (quality, the mistake, the correction).
 * Shared by the game app (writes a record after each game) and the player page (reads, reviews).
 */
import type { Color } from '@arab-chess/chess-core';
import type { Grade, GameReport, MistakeKind, Motif, Phase } from '@arab-chess/analysis';

/**
 * Move grade. Records reviewed before analyzer 2.0 hold only six of the ten grades
 * (brilliant, best, good, inaccuracy, mistake, blunder), all of which are still valid grades.
 */
export type Quality = Grade;
export type { MistakeKind, Phase };

export interface MoveReview {
  ply: number;
  /** Side that played the move. */
  mover: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** White-POV centipawns before and after the move (mates as ±2000). */
  evalBefore: number;
  evalAfter: number;
  /** Win-chance lost by the mover (0..1). */
  loss: number;
  quality: Quality;
  phase: Phase;
  /** Engine's best move in the position before (UCI and SAN), and its main line (SAN). */
  bestUci: string;
  bestSan: string;
  bestLine: string[];
  /** Opponent's best reply after the played move (shows the punishment). */
  replyUci?: string;
  replySan?: string;
  replyLine?: string[];
  kind?: MistakeKind;
  /** Arabic explanation of the mistake and of the correction. */
  why?: string;
  fix?: string;
  /** Thinking time for the move, ms (when known). */
  spentMs?: number;
  /** Tactics the move creates, and tactics in the punishment or missed move (analyzer 2.0+). */
  motifs?: Motif[];
  errorMotifs?: Motif[];
}

export interface SideSummary {
  accuracy: number | null;
  counts: Record<Quality, number>;
  /** Average centipawn loss. */
  acpl: number;
}

export interface GameRecord {
  id: string;
  /** Player names for each side. The computer is named "محرك العرب · level". */
  names: { w: string; b: string };
  /** Which sides are people whose page should show the game. */
  humans: Color[];
  /** Local person who owns each human side (online names stay the real opponent names). */
  owners?: Partial<Record<Color, string>>;
  /** Stable fingerprint of one finished session, so auto-saving never duplicates it. */
  fingerprint?: string;
  mode: 'ai' | 'local' | 'online';
  level?: number;
  levelName?: string;
  startFen: string;
  moves: string[];
  sans: string[];
  result: { score: '1-0' | '0-1' | '1/2-1/2'; winner: Color | null; reason: string; reasonText: string };
  startedAt: number;
  endedAt: number;
  tc: string;
  tcName: string;
  spentMs?: number[];
  opening?: string;
  /**
   * Compact projection of the latest analysis, for the player page. The full versioned report
   * (derived data, doc 6.2) lives in the separate "reports" store, keyed by game id.
   */
  review?: { at: number; engine: string; analyzer?: string; moves: MoveReview[]; sides: { w: SideSummary; b: SideSummary } };
  /** Imported games: where they came from (Lichess or Chess.com), with the player's name there. */
  source?: { site: 'lichess' | 'chesscom'; id: string; url: string; username: string };
  /** pending → reviewing → done (or failed). */
  status: 'pending' | 'done' | 'failed';
}

const DB = 'arab-chess-players';
const STORE = 'games';
/** Derived data, kept apart from the games themselves: one versioned analysis report per game. */
const REPORTS = 'reports';
/** Local people on this device (see profiles.ts): one record each, optional PIN lock. */
const PROFILES = 'profiles';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('endedAt', 'endedAt');
      }
      if (!db.objectStoreNames.contains(REPORTS)) db.createObjectStore(REPORTS, { keyPath: 'gameId' });
      if (!db.objectStoreNames.contains(PROFILES)) db.createObjectStore(PROFILES, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => { resolve(r.result); db.close(); };
    t.onerror = () => { reject(t.error); db.close(); };
  });
}

export const saveRecord = (r: GameRecord) => tx('readwrite', (s) => s.put(r)).then(() => undefined);
export const getRecord = (id: string) => tx<GameRecord | undefined>('readonly', (s) => s.get(id));
export const deleteRecord = (id: string) => tx('readwrite', (s) => s.delete(id)).then(() => tx('readwrite', (s) => s.delete(id), REPORTS)).then(() => undefined);
export const saveReport = (r: GameReport) => tx('readwrite', (s) => s.put(r), REPORTS).then(() => undefined);
export const getReport = (gameId: string) => tx<GameReport | undefined>('readonly', (s) => s.get(gameId), REPORTS);
export const allReports = () => tx<GameReport[]>('readonly', (s) => s.getAll(), REPORTS);
import type { LocalProfile } from './profiles.ts';
export const allProfiles = () => tx<LocalProfile[]>('readonly', (s) => s.getAll(), PROFILES);
export const saveProfile = (p: LocalProfile) => tx('readwrite', (s) => s.put(p), PROFILES).then(() => undefined);

export async function allRecords(): Promise<GameRecord[]> {
  const list = await tx<GameRecord[]>('readonly', (s) => s.getAll());
  return list.sort((a, b) => b.endedAt - a.endedAt);
}

/** Normalised player key: names are compared without case or extra spaces. */
export const playerKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export interface PlayerEntry { name: string; key: string; games: GameRecord[] }

/** Every person who has played on this device, with their games, most active first. */
export function groupPlayers(records: GameRecord[]): PlayerEntry[] {
  const map = new Map<string, PlayerEntry>();
  for (const r of records) {
    for (const c of r.humans) {
      const name = r.owners?.[c] ?? r.names[c];
      const key = playerKey(name);
      let e = map.get(key);
      if (!e) { e = { name, key, games: [] }; map.set(key, e); }
      e.games.push(r);
    }
  }
  return [...map.values()].sort((a, b) => b.games.length - a.games.length);
}

/** The side a player had in a game (null if they did not play it). */
export function sideOf(r: GameRecord, key: string): Color | null {
  for (const c of r.humans) if (playerKey(r.owners?.[c] ?? r.names[c]) === key) return c;
  return null;
}

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Fingerprint of one finished session: same session re-saved is the same game, a rematch is not. */
export function gameFingerprint(r: Pick<GameRecord, 'names' | 'mode' | 'startFen' | 'moves' | 'startedAt' | 'result'>): string {
  return [r.mode, r.startedAt, r.names.w, r.names.b, r.startFen, r.moves.join(' '), r.result.score].join('|');
}
export const isDuplicateGame = (records: GameRecord[], fingerprint: string) =>
  records.some((r) => (r.fingerprint ?? gameFingerprint(r)) === fingerprint);
