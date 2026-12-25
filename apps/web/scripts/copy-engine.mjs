// Copies vendor files into public/ at build time.
// The chess engine is not copied from anywhere: محرك العرب (our own engine, /engine) is built to
// WebAssembly and committed at public/arab-engine/arab-engine.wasm (rebuild: npm run engine:wasm).
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// Meshopt decoder (MIT), self-hosted so loading a pack never touches a CDN.
const moDir = dirname(require.resolve('meshoptimizer'));
const vendor = join(here, '..', 'public', 'vendor');
mkdirSync(vendor, { recursive: true });
cpSync(join(moDir, 'meshopt_decoder.cjs'), join(vendor, 'meshopt_decoder.js'));
console.log('meshopt decoder copied to public/vendor');

// Engine builds (SIMD + scalar no-SIMD for old browsers): committed as base64 text
// so they can travel through text-only pushes, decoded here into public/ at
// build/dev time. The .b64 files are the source of truth for the deployed engine;
// see docs/ENGINE_VERSIONS.md for fingerprints.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
for (const [b64Name, wasmName, label] of [
  ['arab-engine.wasm.b64', 'arab-engine.wasm', 'SIMD engine'],
  ['arab-engine-scalar.wasm.b64', 'arab-engine-scalar.wasm', 'scalar engine'],
]) {
  const b64 = join(here, '..', b64Name);
  if (existsSync(b64)) {
    const bytes = Buffer.from(readFileSync(b64, 'utf8').replace(/\s+/g, ''), 'base64');
    writeFileSync(join(here, '..', 'public', 'arab-engine', wasmName), bytes);
    console.log(`${label} decoded (${bytes.length} bytes)`);
  }
}
