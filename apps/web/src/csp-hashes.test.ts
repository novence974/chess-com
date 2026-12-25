import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The CSP in public/_headers allows inline <script>/<style> blocks by exact
// sha256 hash only. If an inline block changes and the hash is not recomputed,
// the browser silently blocks it: in Dec 2026 that killed the pre-paint skin
// script, so html.skin-classic was never set, classic.css never applied, and
// the live layout/board geometry broke while local (header-less) tests passed.
// This test recomputes every inline block's hash and demands it in _headers.
const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const headers = readFileSync(join(webRoot, 'public/_headers'), 'utf8');

const hash = (body: string) => 'sha256-' + createHash('sha256').update(body).digest('base64');

for (const file of ['index.html', 'player.html', 'novence.html', 'connect.html', 'public/404.html', 'public/privacy.html']) {
  test(`CSP hashes cover every inline block in ${file}`, () => {
    const html = readFileSync(join(webRoot, file), 'utf8');
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      assert.ok(headers.includes(hash(m[1]!)), `${file}: inline script hash ${hash(m[1]!)} missing from public/_headers`);
    }
    for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
      assert.ok(headers.includes(hash(m[1]!)), `${file}: inline style hash ${hash(m[1]!)} missing from public/_headers`);
    }
  });
}
