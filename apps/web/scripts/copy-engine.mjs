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
