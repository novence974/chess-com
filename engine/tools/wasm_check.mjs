// Run perft and bench on the WebAssembly build under Node.
// Usage: node engine/tools/wasm_check.mjs apps/web/public/arab-engine/arab-engine.wasm
import { readFileSync } from 'node:fs';
const out = [];
let w;
const dec = new TextDecoder(), enc = new TextEncoder();
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]), { env: {
  js_now_ms: () => performance.now(),
  js_print: (p, l) => out.push(dec.decode(new Uint8Array(w.memory.buffer, p, l))),
} });
w = instance.exports;
const run = (c) => { const b = enc.encode(c); const p = w.arab_input(b.length); new Uint8Array(w.memory.buffer, p, b.length).set(b); w.arab_command(); return out.splice(0).join('\n'); };
const PERFT = [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 5, 4865609],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 4, 4085603],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 5, 674624],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 4, 422333],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 4, 2103487],
  ['r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', 4, 3894594],
];
let fail = 0;
for (const [fen, d, want] of PERFT) {
  run(`position fen ${fen}`);
  const t0 = performance.now();
  const got = Number(run(`go perft ${d}`).split(' ')[1]);
  const ok = got === want; if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} perft ${d} ${got} (${want}) ${(performance.now() - t0).toFixed(0)} ms`);
}
console.log('bench', run('bench 12'));
process.exit(fail ? 1 : 0);
