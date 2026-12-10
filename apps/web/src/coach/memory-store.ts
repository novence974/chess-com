/**
 * Device storage for the mistake memory (track 5), one list of cards per player. Kept in
 * localStorage until accounts exist; the cards are plain JSON so they move to the server as is.
 */
import type { GameReport } from '@arab-chess/analysis';
import { answer, cardsFromReport, type MistakeCard } from '@arab-chess/coach';

const key = (player: string) => `arab-chess:coach:${player}`;
/** Kept on the device per player. The account keeps every card; sync brings any older ones back. */
export const MAX_CARDS = 5000;

export function loadCards(player: string): MistakeCard[] {
  try { return JSON.parse(localStorage.getItem(key(player)) ?? '[]') as MistakeCard[]; } catch { return []; }
}

export function saveCards(player: string, cards: MistakeCard[]): void {
  localStorage.setItem(key(player), JSON.stringify(cards.slice(-MAX_CARDS)));
}

/** Add cards for any reviewed game not yet in the memory. Returns the full list. */
export function syncCards(player: string, games: { report: GameReport; side: 'w' | 'b' }[], now = Date.now()): MistakeCard[] {
  const cards = loadCards(player);
  const ids = new Set(cards.map((c) => c.id));
  let added = 0;
  for (const g of games) for (const c of cardsFromReport(g.report, g.side, now, ids)) { cards.push(c); ids.add(c.id); added++; }
  if (added) saveCards(player, cards);
  return cards;
}

export function recordAnswer(player: string, id: string, correct: boolean, now = Date.now()): void {
  const cards = loadCards(player);
  const i = cards.findIndex((c) => c.id === id);
  if (i < 0) return;
  cards[i] = answer(cards[i]!, correct, now);
  saveCards(player, cards);
}
