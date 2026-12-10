/**
 * Player archive: every finished game, kept per player on this device (IndexedDB), with its full
 * details and, once reviewed, an analysis of every move (quality, the mistake, the correction).
 * Shared by the game app (writes a record after each game) and the player page (reads, reviews).
 */
import type { Color } from '@arab-chess/chess-core';

export type Quality = 'brilliant' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
export type Phase = 'opening' | 'middlegame' | 'endgame';

/** Why a move was a mistake, used for Arabic explanations and for the player's weakness stats. */
export type MistakeKind =
  | 'missed-mate' | 'allowed-mate' | 'hung-piece' | 'missed-capture' | 'bad-trade' | 'king-safety' | 'positional';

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
  /** Filled by the review. */
  review?: { at: number; engine: string; moves: MoveReview[]; sides: { w: SideSummary; b: SideSummary } };
  /** pending → reviewing → done (or failed). */
  status: 'pending' | 'done' | 'failed';
}

const DB = 'arab-chess-players';
const STORE = 'games';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('endedAt', 'endedAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => { resolve(r.result); db.close(); };
    t.onerror = () => { reject(t.error); db.close(); };
  });
}

export const saveRecord = (r: GameRecord) => tx('readwrite', (s) => s.put(r)).then(() => undefined);
export const getRecord = (id: string) => tx<GameRecord | undefined>('readonly', (s) => s.get(id));
export const deleteRecord = (id: string) => tx('readwrite', (s) => s.delete(id)).then(() => undefined);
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
      const name = r.names[c];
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
  for (const c of r.humans) if (playerKey(r.names[c]) === key) return c;
  return null;
}

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
