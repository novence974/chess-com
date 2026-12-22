/**
 * Local people on a shared device: each person has their own record (their games, statistics
 * and mistakes only), can switch clearly, and may protect it with a local PIN.
 *
 * Honest limit: the PIN is a shared-device lock, not a server account and not encryption.
 * Records still live in this browser's IndexedDB; the PIN only stops another person using
 * this browser from opening the record through the site. Real account isolation is the
 * Supabase row-level-security path (docs/CONNECT.md).
 */
import { groupPlayers, playerKey, sideOf, type GameRecord } from './archive.ts';

export interface LocalProfile {
  /** Normalised name key (same rule as the archive). */
  key: string;
  name: string;
  createdAt: number;
  /** PBKDF2 hash of the PIN, base64. Never the PIN itself. Absent = no PIN. */
  pinHash?: string;
  pinSalt?: string;
}

/** Profiles to create so every existing player (including «أنا») keeps their record. */
export function migrateProfiles(records: GameRecord[], existing: LocalProfile[], now = Date.now()): LocalProfile[] {
  const have = new Set(existing.map((p) => p.key));
  const added = groupPlayers(records)
    .filter((p) => !have.has(p.key))
    .map((p) => ({ key: p.key, name: p.name, createdAt: now }));
  return [...existing, ...added];
}

export function newProfile(name: string, now = Date.now()): LocalProfile | null {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 40) return null;
  return { key: playerKey(clean), name: clean, createdAt: now };
}

/** Only this person's games: the isolation rule every view must use. */
export function profileGames(records: GameRecord[], key: string): GameRecord[] {
  return records.filter((r) => sideOf(r, key) !== null);
}

export const isLocked = (p: LocalProfile, unlocked: ReadonlySet<string>): boolean =>
  !!p.pinHash && !unlocked.has(p.key);

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 120_000 }, key, 256);
  return b64(new Uint8Array(bits));
}

/** Set (or replace) a profile's PIN. Returns a copy; the PIN itself is never stored. */
export async function withPin(p: LocalProfile, pin: string): Promise<LocalProfile> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { ...p, pinSalt: b64(salt), pinHash: await derive(pin, salt) };
}

export const withoutPin = (p: LocalProfile): LocalProfile => {
  const { pinHash: _h, pinSalt: _s, ...rest } = p;
  return rest;
};

export async function verifyPin(p: LocalProfile, pin: string): Promise<boolean> {
  if (!p.pinHash || !p.pinSalt) return true;
  const got = await derive(pin, unb64(p.pinSalt));
  if (got.length !== p.pinHash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ p.pinHash.charCodeAt(i);
  return diff === 0;
}

export const validPin = (pin: string): boolean => /^\d{4,8}$/.test(pin.trim());
