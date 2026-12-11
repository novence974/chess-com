import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeText, DEFAULT_CHAT_PREFS, loadChatPrefs, onIncoming, POPUP_MS } from './chat-notify.ts';

const msg = { from: 'DaT_number', text: 'gg' };

test('a message from the opponent: red mark and a 3-second pop-up by default', () => {
  assert.equal(POPUP_MS, 3000);
  assert.deepEqual(onIncoming(DEFAULT_CHAT_PREFS, { unread: 0 }, msg, 'Khalilzh', false), { unread: 1, popup: 'DaT_number: gg' });
  assert.deepEqual(onIncoming(DEFAULT_CHAT_PREFS, { unread: 1 }, msg, 'Khalilzh', false).unread, 2);
});

test('each way can be chosen on its own, and chat can be switched off', () => {
  assert.deepEqual(onIncoming({ enabled: true, badge: true, popup: false }, { unread: 0 }, msg, 'me', false), { unread: 1, popup: null });
  assert.deepEqual(onIncoming({ enabled: true, badge: false, popup: true }, { unread: 0 }, msg, 'me', false), { unread: 0, popup: 'DaT_number: gg' });
  assert.deepEqual(onIncoming({ enabled: false, badge: true, popup: true }, { unread: 0 }, msg, 'me', false), { unread: 0, popup: null });
});

test('no announcement for my own lines, the site, or while the chat is open', () => {
  assert.equal(onIncoming(DEFAULT_CHAT_PREFS, { unread: 0 }, { from: 'khalilzh', text: 'hi' }, 'Khalilzh', false).popup, null);
  assert.equal(onIncoming(DEFAULT_CHAT_PREFS, { unread: 0 }, { from: 'lichess', text: 'Takeback sent' }, 'Khalilzh', false).popup, null);
  assert.deepEqual(onIncoming(DEFAULT_CHAT_PREFS, { unread: 0 }, msg, 'Khalilzh', true), { unread: 0, popup: null });
});

test('badge text and stored settings', () => {
  assert.deepEqual([badgeText(0), badgeText(3), badgeText(12)], ['', '3', '9+']);
  assert.deepEqual(loadChatPrefs(null), DEFAULT_CHAT_PREFS);
  assert.deepEqual(loadChatPrefs({ popup: false, enabled: 'x' }), { enabled: true, badge: true, popup: false });
});
