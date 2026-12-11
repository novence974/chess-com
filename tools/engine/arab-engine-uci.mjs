#!/usr/bin/env node
/**
 * محرك العرب as a command-line UCI engine: reads UCI commands on stdin, writes on stdout.
 * Lets the server (STOCKFISH_PATH=node, args=[this file]) and tests run our own engine the same
 * way they run Stockfish. Uses the same arab-engine.wasm the browser uses.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const wasmPath = process.argv[2] ?? fileURLToPath(new URL('../../apps/web/public/arab-engine/arab-engine.wasm', import.meta.url));
const decoder = new TextDecoder(), encoder = new TextEncoder();
let wasm;
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {
  env: {
    js_now_ms: () => performance.now(),
    js_print: (ptr, len) => process.stdout.write(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, len)) + '\n'),
  },
});
wasm = instance.exports;
const run = (cmd) => {
  const bytes = encoder.encode(cmd);
  const ptr = wasm.arab_input(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  wasm.arab_command();
};
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === 'quit') process.exit(0);
  run(line);
}
