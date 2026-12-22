/**
 * اكتمال مفاتيح الترجمة: كل مفتاح عربي له مقابل إنجليزي والعكس، ولا قيمة فارغة.
 * i18n completeness: every Arabic key has an English twin and vice versa, none empty.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ar } from './ar.ts';
import { en } from './en.ts';

test('ar and en dictionaries have exactly the same keys', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ar).sort());
});

test('no translation value is empty', () => {
  for (const [k, v] of Object.entries(ar)) assert.ok(v.trim().length > 0, `ar:${k}`);
  for (const [k, v] of Object.entries(en)) assert.ok(v.trim().length > 0, `en:${k}`);
});

test('placeholders match between languages', () => {
  const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of Object.keys(ar) as (keyof typeof ar)[]) {
    assert.deepEqual(ph(en[k]), ph(ar[k]), k);
  }
});
