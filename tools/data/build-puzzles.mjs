// Builds the free, offline puzzle packs from the Lichess puzzle database (CC0).
// Input: the CSV on stdin (PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags).
// Output: apps/web/public/data/puzzles/<theme>.json, small enough to lazy-load one theme at a time.
// Run in CI (see .github/workflows/build-data.yml):
//   curl -sL https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | head -n 600000 | node tools/data/build-puzzles.mjs
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'apps', 'web', 'public', 'data', 'puzzles');
mkdirSync(out, { recursive: true });

// Our categories: id -> Lichess themes that qualify (any of).
const CATS = {
  mate1: ['mateIn1'], mate2: ['mateIn2'], mate3: ['mateIn3'],
  fork: ['fork'], pin: ['pin'], skewer: ['skewer'], discovered: ['discoveredAttack', 'doubleCheck'],
  sacrifice: ['sacrifice'], hanging: ['hangingPiece'], backrank: ['backRankMate'],
  deflection: ['deflection', 'attraction'], endgame: ['endgame'], mix: null,
};
const PER = 360; // puzzles per category
const BANDS = [[400, 1000], [1000, 1400], [1400, 1800], [1800, 2200], [2200, 3200]];
const perBand = Math.ceil(PER / BANDS.length);
const buckets = Object.fromEntries(Object.keys(CATS).map((k) => [k, BANDS.map(() => [])]));

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let n = 0;
for await (const line of rl) {
  if (!n++ && line.startsWith('PuzzleId')) continue;
  const [id, fen, moves, rating, rd, pop, plays, themes] = line.split(',');
  const r = Number(rating);
  if (Number(rd) > 95 || Number(pop) < 85 || Number(plays) < 300) continue;
  const th = themes.split(' ');
  const band = BANDS.findIndex(([a, b]) => r >= a && r < b);
  if (band < 0) continue;
  const rec = [id, fen, moves, r, th.filter((t) => t !== 'short' && t !== 'long' && t !== 'oneMove' && t !== 'veryLong').join(' ')];
  for (const [cat, want] of Object.entries(CATS)) {
    const b = buckets[cat][band];
    if (b.length >= perBand) continue;
    if (want ? want.some((t) => th.includes(t)) : Math.random() < 0.25) { b.push(rec); }
  }
}
const index = {};
for (const [cat, bands] of Object.entries(buckets)) {
  const list = bands.flat().sort((a, b) => a[3] - b[3]);
  index[cat] = list.length;
  writeFileSync(join(out, `${cat}.json`), JSON.stringify(list));
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ source: 'Lichess puzzle database (CC0), database.lichess.org', built: new Date().toISOString().slice(0, 10), counts: index }));
console.log('read', n, 'lines', index);
