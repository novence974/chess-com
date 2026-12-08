// Copies the Stockfish Lite (single-threaded) engine from node_modules into public/engine.
// The engine is kept out of git: it is a GPL-3.0 binary pulled from npm at build time,
// isolated behind @arab-chess/engine so it can be replaced before commercial launch.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('stockfish/package.json'));
const out = join(here, '..', 'public', 'engine');
mkdirSync(out, { recursive: true });
for (const f of ['stockfish-18-lite-single.js', 'stockfish-18-lite-single.wasm']) {
  const src = join(pkgDir, 'bin', f);
  if (!existsSync(src)) throw new Error(`missing ${src}`);
  cpSync(src, join(out, f));
}
cpSync(join(pkgDir, 'Copying.txt'), join(out, 'STOCKFISH-LICENSE.txt'));
console.log('engine copied to public/engine');

// Meshopt decoder (MIT), self-hosted so loading a pack never touches a CDN.
const moDir = dirname(require.resolve('meshoptimizer'));
const vendor = join(here, '..', 'public', 'vendor');
mkdirSync(vendor, { recursive: true });
cpSync(join(moDir, 'meshopt_decoder.cjs'), join(vendor, 'meshopt_decoder.js'));
console.log('meshopt decoder copied to public/vendor');
