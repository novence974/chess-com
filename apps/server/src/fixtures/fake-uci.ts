/**
 * A tiny UCI engine for tests: legal moves from our rules core, a material-only score, MultiPV.
 * Speaks just enough UCI for UciProcessEngine (uci, isready, setoption, position fen, go, quit).
 */
import { createInterface } from 'node:readline';
import { ChessGame } from '@arab-chess/chess-core';

const VALUE: Record<string, number> = { p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 };
let fen = '';
let multiPv = 1;
const out = (s: string) => process.stdout.write(`${s}\n`);

function material(g: ChessGame): number {
  let s = 0;
  for (const ch of g.fen.split(' ')[0]!) {
    const v = VALUE[ch.toLowerCase()];
    if (v !== undefined) s += ch === ch.toLowerCase() ? -v : v;
  }
  return g.turn === 'w' ? s : -s;
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const t = line.trim();
  if (t === 'uci') { out('id name FakeFish 1.0'); out('option name MultiPV type spin default 1 min 1 max 5'); out('uciok'); }
  else if (t === 'isready') out('readyok');
  else if (t.startsWith('setoption name MultiPV value ')) multiPv = Number(t.split(' ').pop());
  else if (t.startsWith('position fen ')) fen = t.slice('position fen '.length);
  else if (t.startsWith('go')) {
    const g = new ChessGame(fen);
    const scored = g.legalMovesUci().map((m) => {
      const n = new ChessGame(fen);
      n.moveUci(m);
      const st = n.status();
      return { m, cp: st.kind === 'checkmate' ? 100000 : -material(n) };
    }).sort((a, b) => b.cp - a.cp);
    scored.slice(0, multiPv).forEach((x, i) => {
      const score = x.cp >= 100000 ? 'mate 1' : `cp ${x.cp}`;
      out(`info depth 3 seldepth 3 multipv ${i + 1} score ${score} nodes 10 pv ${x.m}`);
    });
    out(`bestmove ${scored[0]?.m ?? '0000'}`);
  } else if (t === 'quit') process.exit(0);
});
