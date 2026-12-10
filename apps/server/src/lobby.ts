/**
 * Matchmaking (doc 3.3): players seeking the same time control and rated flag are paired when
 * their ratings are close. The acceptable gap starts narrow and widens the longer a player
 * waits, so nobody waits forever and close games come first.
 */
import type { TimeControl } from '@arab-chess/protocol';

export interface Seek { userId: string; rating: number; tc: TimeControl; rated: boolean; since: number }

export const GAP_START = 150, GAP_PER_SEC = 25, GAP_MAX = 700;
export const gapAfter = (waitMs: number) => Math.min(GAP_MAX, GAP_START + (GAP_PER_SEC * waitMs) / 1000);

const poolKey = (s: Pick<Seek, 'tc' | 'rated'>) => `${s.tc.initialMs}+${s.tc.incrementMs}:${s.rated ? 'r' : 'c'}`;

export class Matchmaker {
  private seeks = new Map<string, Seek>();

  add(s: Seek): void { this.seeks.set(s.userId, s); }
  remove(userId: string): boolean { return this.seeks.delete(userId); }
  has(userId: string): boolean { return this.seeks.has(userId); }
  get size(): number { return this.seeks.size; }

  /** Pair everyone who can be paired now. Each pair is removed from the pool. */
  pairs(now: number): [Seek, Seek][] {
    const out: [Seek, Seek][] = [];
    const byPool = new Map<string, Seek[]>();
    for (const s of this.seeks.values()) {
      const k = poolKey(s);
      byPool.set(k, [...(byPool.get(k) ?? []), s]);
    }
    for (const list of byPool.values()) {
      // Longest-waiting first: they have the widest window and the strongest claim.
      list.sort((a, b) => a.since - b.since);
      const taken = new Set<string>();
      for (const a of list) {
        if (taken.has(a.userId)) continue;
        let best: Seek | null = null;
        for (const b of list) {
          if (b === a || taken.has(b.userId)) continue;
          const gap = Math.abs(a.rating - b.rating);
          // Both sides must accept the gap.
          if (gap > Math.min(gapAfter(now - a.since), gapAfter(now - b.since))) continue;
          if (!best || gap < Math.abs(a.rating - best.rating)) best = b;
        }
        if (best) {
          taken.add(a.userId); taken.add(best.userId);
          this.seeks.delete(a.userId); this.seeks.delete(best.userId);
          out.push([a, best]);
        }
      }
    }
    return out;
  }
}
