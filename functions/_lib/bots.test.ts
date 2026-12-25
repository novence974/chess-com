import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBot, botSlug, botToken, deleteBot, listBots, setBotToken } from './bots.ts';

/** Minimal in-memory D1 stand-in for the exact queries bots.ts issues. */
function fakeDb() {
  const bots = new Map<string, any>();
  const settings = new Map<string, string>();
  const prep = (sql: string) => ({
    bind(...v: unknown[]) {
      return {
        async first() {
          if (sql.includes('COUNT(*)')) return { n: bots.size };
          if (sql.includes("key='bot_token_enc'")) return settings.has('bot_token_enc') ? { value: settings.get('bot_token_enc') } : null;
          if (sql.includes('FROM settings')) return settings.has(String(v[0])) ? { value: settings.get(String(v[0])) } : null;
          if (sql.includes('FROM bots WHERE id=?')) return bots.get(String(v[0])) ?? null;
          return null;
        },
        async all() { return { results: [...bots.values()].sort((a, b) => a.created_at - b.created_at) }; },
        async run() {
          if (sql.startsWith('INSERT INTO bots')) bots.set(String(v[0]), { id: v[0], name: v[1], username: v[2], token_enc: v[3], created_at: v[4] });
          else if (sql.startsWith('INSERT INTO settings')) settings.set(String(v[0]), String(v[1]));
          else if (sql.startsWith('UPDATE bots')) { const b = bots.get(String(v[1])); if (b) b.token_enc = v[0]; return { meta: { changes: b ? 1 : 0 } }; }
          else if (sql.startsWith('DELETE FROM bots')) bots.delete(String(v[0]));
          return { meta: { changes: 1 } };
        },
      };
    },
    async run() { return { meta: { changes: 0 } }; },
    async first() { return prep(sql).bind().first(); },
    async all() { return prep(sql).bind().all(); },
  });
  return { prepare: prep, _bots: bots, _settings: settings } as any;
}

test('two bots are fully isolated: tokens, panels ids and deletion', async () => {
  const env = { DB: fakeDb() } as any;
  const seeded = await listBots(env);
  assert.equal(seeded[0]?.name, 'Northna');
  const second = await addBot(env, 'Second Bot', 'second-bot', 'lip_second_token_value');
  await setBotToken(env, 'northna', 'lip_northna_token_value');
  const a = await botToken(env, 'northna');
  const b = await botToken(env, second.id);
  assert.equal(a?.token, 'lip_northna_token_value');
  assert.equal(b?.token, 'lip_second_token_value');
  assert.notEqual(a?.bot.id, b?.bot.id);
  // Stored rows hold ciphertext only, never the plaintext token.
  const raw = JSON.stringify([...env.DB._bots.values()]);
  assert.ok(!raw.includes('lip_northna_token_value') && !raw.includes('lip_second_token_value'));
  // Clearing/deleting one bot leaves the other untouched.
  await setBotToken(env, second.id, null);
  assert.equal((await botToken(env, second.id))?.token, null);
  assert.equal((await botToken(env, 'northna'))?.token, 'lip_northna_token_value');
  await deleteBot(env, second.id);
  assert.deepEqual((await listBots(env)).map((x) => x.id), ['northna']);
  assert.equal(botSlug('Second Bot'), 'second-bot');
});
