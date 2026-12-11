/**
 * How a game-chat message reaches the player, chosen in the settings (like Lichess):
 * a red mark on the chat button, a short pop-up (3 seconds), or chat switched off entirely.
 * Pure decisions here; main.ts draws them.
 */
export interface ChatPrefs {
  /** Chat on at all. Off: messages are neither shown nor announced, and sending is closed. */
  enabled: boolean;
  /** Red mark with the unread count on the chat button. */
  badge: boolean;
  /** The message pops up over the board for POPUP_MS. */
  popup: boolean;
}

export const POPUP_MS = 3000;
export const DEFAULT_CHAT_PREFS: ChatPrefs = { enabled: true, badge: true, popup: true };

export interface ChatState { unread: number }

export interface Incoming { from: string; text: string }

export interface Notice { unread: number; popup: string | null }

/**
 * A message arrived. `me` is the player's own name; `sheetOpen` when the chat is on screen
 * (then nothing is announced: the player is reading it). Messages from the site itself
 * ("lichess") are not announced either.
 */
export function onIncoming(p: ChatPrefs, st: ChatState, m: Incoming, me: string | null, sheetOpen: boolean): Notice {
  const mine = !!me && m.from.toLowerCase() === me.toLowerCase();
  if (!p.enabled || mine || sheetOpen || m.from.toLowerCase() === 'lichess') return { unread: st.unread, popup: null };
  return { unread: p.badge ? st.unread + 1 : 0, popup: p.popup ? `${m.from}: ${m.text}` : null };
}

/** Text of the red mark: nothing, the count, or 9+. */
export const badgeText = (unread: number) => (unread <= 0 ? '' : unread > 9 ? '9+' : String(unread));

export function loadChatPrefs(raw: unknown): ChatPrefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<ChatPrefs>;
  const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return { enabled: b(o.enabled, true), badge: b(o.badge, true), popup: b(o.popup, true) };
}
