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

import { readFileSync } from 'node:fs';
import { translateExact } from './index.ts';

test('exact UI strings translate and unknown strings pass through', () => {
  assert.equal(translateExact('الإعدادات', 'en'), 'Settings');
  assert.equal(translateExact('Settings', 'en'), 'Settings');
  assert.equal(translateExact('اسم لاعب', 'en'), 'اسم لاعب');
  assert.equal(translateExact('الإعدادات', 'ar'), 'الإعدادات');
});

test('every Arabic static string in index/player is in the dictionary', () => {
  const known = new Set(Object.values(ar));
  const missing: string[] = [];
  for (const file of ['../../index.html', '../../player.html']) {
    const html = readFileSync(new URL(file, import.meta.url), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
    const texts = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]!.replace(/\s+/g, ' ').trim());
    const attrs = [...html.matchAll(/(?:aria-label|placeholder|title)="([^"]+)"/g)].map((m) => m[1]!);
    for (const text of [...texts, ...attrs]) {
      if (/[\u0600-\u06FF]/.test(text) && !known.has(text)) missing.push(`${file}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('applyStatic cannot retrigger its own MutationObserver (render-starving loop)', () => {
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  assert.match(src, /observer\?\.disconnect\(\)/);
  assert.match(src, /el\.textContent !== value/);
  assert.match(src, /observer\.observe\(document\.body/);
});
