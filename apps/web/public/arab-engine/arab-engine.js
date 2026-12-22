/*
 * محرك العرب (Arab Engine): Web Worker wrapper.
 * Speaks UCI over postMessage, like any UCI engine worker: post a command string,
 * receive output lines. The engine itself is arab-engine.wasm (built from /engine, our own code).
 *
 * Two builds sit beside this script: arab-engine.wasm (SIMD128, faster NNUE) and
 * arab-engine-scalar.wasm (no SIMD, for Safari older than 16.4 and other old browsers).
 * The page asks for ?engine=scalar when its SIMD probe fails; if the SIMD build still
 * fails to instantiate here, we fall back to the scalar build automatically, so the
 * engine never dies just because the browser is old.
 */
'use strict';
let wasm = null;
const queue = [];
const decoder = new TextDecoder();
const encoder = new TextEncoder();

function run(cmd) {
  const bytes = encoder.encode(cmd);
  const ptr = wasm.arab_input(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  wasm.arab_command();
}

function load(file) {
  const url = new URL(file, self.location.href);
  return fetch(url)
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`); return r.arrayBuffer(); })
    .then((buf) => WebAssembly.instantiate(buf, {
      env: {
        js_now_ms: () => performance.now(),
        js_print: (ptr, len) => postMessage(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, len))),
      },
    }));
}

const wantScalar = new URL(self.location.href).searchParams.get('engine') === 'scalar';
const first = wantScalar ? 'arab-engine-scalar.wasm' : 'arab-engine.wasm';
load(first)
  .catch((err) => {
    if (wantScalar) throw err;
    return load('arab-engine-scalar.wasm');
  })
  .then(({ instance }) => {
    wasm = instance.exports;
    while (queue.length) run(queue.shift());
  })
  .catch((err) => { setTimeout(() => { throw err; }); });

self.onmessage = (e) => {
  const cmd = String(e.data);
  if (wasm) run(cmd); else queue.push(cmd);
};
