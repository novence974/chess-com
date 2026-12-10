// Builds apps/web/public/data/openings.json from lichess-org/chess-openings (CC0):
// [eco, name, uciMoves, epd] for every named line, used to name a game's opening and to browse lines.
// Refresh the source: curl -sSfo tools/data/openings-src/a.tsv https://raw.githubusercontent.com/lichess-org/chess-openings/master/a.tsv (b..e)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', '..', 'packages', 'chess-core', 'package.json'));
const { Chess } = require('chess.js');
const out = [];
for (const v of 'abcde') {
  const lines = readFileSync(join(here, 'openings-src', `${v}.tsv`), 'utf8').trim().split('\n').slice(1);
  for (const l of lines) {
    const [eco, name, pgn] = l.split('\t');
    const c = new Chess();
    c.loadPgn(pgn);
    const uci = c.history({ verbose: true }).map((m) => m.lan).join(' ');
    const epd = c.fen().split(' ').slice(0, 4).join(' ');
    out.push([eco, name, uci, epd]);
  }
}
const dir = join(here, '..', '..', 'apps', 'web', 'public', 'data');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'openings.json'), JSON.stringify(out));
console.log(out.length, 'openings');
