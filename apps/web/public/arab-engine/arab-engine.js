/*
 * محرك العرب (Arab Engine): Web Worker wrapper.
 * Speaks UCI over postMessage, like any UCI engine worker: post a command string,
 * receive output lines. The engine itself is arab-engine.wasm (built from /engine, our own code).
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

const wasmUrl = new URL('arab-engine.wasm', self.location.href);
fetch(wasmUrl)
  .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status} for ${wasmUrl}`); return r.arrayBuffer(); })
  .then((buf) => WebAssembly.instantiate(buf, {
    env: {
      js_now_ms: () => performance.now(),
      js_print: (ptr, len) => postMessage(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, len))),
    },
  }))
  .then(({ instance }) => {
    wasm = instance.exports;
    while (queue.length) run(queue.shift());
  })
  .catch((err) => { setTimeout(() => { throw err; }); });

self.onmessage = (e) => {
  const cmd = String(e.data);
  if (wasm) run(cmd); else queue.push(cmd);
};
