import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardArtUrl, theme2dById, THEMES_2D } from './themes2d.ts';
import { PIECE_CODES, PIECE_SETS, pieceSvg, pieceUrl } from './pieces2d.ts';

/** WCAG relative-luminance contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

test('the ten approved themes and the two older ones, each with its own piece set', () => {
  const ids = THEMES_2D.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['green', 'arabesque', 'walnut', 'marble', 'neon', 'retro', 'pixel', 'glass', 'runes', 'watercolor', 'slate', 'dark']) assert.ok(ids.includes(id), id);
  for (const t of THEMES_2D) assert.ok(PIECE_SETS[t.pieces], `${t.id} uses a known piece set`);
  // Saved choices from before keep working; unknown ones fall back to the first theme.
  assert.equal(theme2dById('walnut').id, 'walnut');
  assert.equal(theme2dById('nope').id, 'green');
});

test('coordinates stay readable on their squares in every theme', () => {
  for (const t of THEMES_2D) {
    assert.ok(contrast(t.coordLight, t.light) >= 3, `${t.id}: rank/file letters on light squares (${contrast(t.coordLight, t.light).toFixed(2)})`);
    assert.ok(contrast(t.coordDark, t.dark) >= 3, `${t.id}: rank/file letters on dark squares (${contrast(t.coordDark, t.dark).toFixed(2)})`);
  }
});

test('framed themes draw their art as one SVG; flat ones have none', () => {
  for (const t of THEMES_2D) {
    const url = boardArtUrl(t);
    if (t.pad === 0) { assert.equal(url, null, t.id); continue; }
    assert.ok(t.pad > 0 && t.pad < 80, `${t.id}: frame leaves room for the squares`);
    const svg = decodeURIComponent(url!.slice('url("data:image/svg+xml;charset=utf-8,'.length, -2));
    assert.match(svg, /^<svg [^>]*viewBox="0 0 1000 1000"/, t.id);
    assert.ok(svg.endsWith('</svg>'), t.id);
    assert.ok(!/NaN|undefined/.test(svg), `${t.id}: no broken numbers`);
    assert.equal(boardArtUrl(t), url, `${t.id}: cached`);
  }
});

test('every piece of every set is a self-contained SVG', () => {
  for (const set of Object.keys(PIECE_SETS) as (keyof typeof PIECE_SETS)[]) {
    const seen = new Set<string>();
    for (const code of PIECE_CODES) {
      const s = pieceSvg(code, set);
      assert.match(s, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="3 4 94 94">/, `${set} ${code}`);
      assert.ok(!/NaN|undefined/.test(s), `${set} ${code}`);
      assert.ok(!/(href|src)=/.test(s), `${set} ${code}: no outside references`);
      seen.add(s);
      assert.equal(pieceUrl(code, set), pieceUrl(code, set));
    }
    assert.equal(seen.size, PIECE_CODES.length, `${set}: twelve different pieces`);
  }
  // The default stays the original set (the coach's diagrams use it).
  assert.equal(pieceSvg('wk'), pieceSvg('wk', 'classic'));
});
