#!/usr/bin/env node
/**
 * Asset pack builder: turns a source glTF/GLB into a mobile-ready pack.
 *   node tools/assets/build-pack.mjs <input.glb> <outDir> [--tex 1024] [--board-tex 2048] [--ratio 0.4]
 * Steps: dedup -> prune -> weld -> simplify (meshoptimizer) -> resize textures -> WebP -> quantize -> meshopt.
 * Output: <outDir>/set.glb (+ the pack.json written by hand per pack).
 * Geometry is compressed with EXT_meshopt_compression (lossless on quantized data, roughly halves the GLB).
 * The app self-hosts the ~30 KB decoder (apps/web/public/vendor/meshopt_decoder.js), so no CDN is involved.
 *   node tools/assets/build-pack.mjs --meshopt-only <in.glb> <out.glb>   re-compresses an existing pack GLB.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, quantize, textureCompress, resample, reorder, meshopt } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const deps = { 'meshopt.simplifier': MeshoptSimplifier, 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder };
const compressGeometry = () => [reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: 'medium' })];

if (process.argv[2] === '--meshopt-only') {
  const [, inFile, outFile] = process.argv.slice(2);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies(deps);
  const doc = await io.read(inFile);
  await doc.transform(...compressGeometry());
  await io.write(outFile, doc);
  console.log(`wrote ${outFile}: ${(statSync(outFile).size / 1e6).toFixed(2)} MB`);
  process.exit(0);
}

const [input, outDir, ...rest] = process.argv.slice(2);
if (!input || !outDir) { console.error('usage: build-pack.mjs <input.glb> <outDir> [--tex N] [--board-tex N] [--ratio R]'); process.exit(1); }
const arg = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? Number(rest[i + 1]) : d; };
const TEX = arg('--tex', 1024), BOARD_TEX = arg('--board-tex', 2048), RATIO = arg('--ratio', 0.4);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies(deps);
const doc = await io.read(input);

await doc.transform(
  dedup(),
  prune(),
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: Number(process.env.SIMPLIFY_ERROR ?? 0.001), lockBorder: false }),
  resample(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [BOARD_TEX, BOARD_TEX], pattern: /Chessboard/i }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [TEX, TEX], pattern: /^(?!.*Chessboard).*/i }),
  quantize(),
  prune(),
  ...compressGeometry(),
);

mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'set.glb');
await io.write(out, doc);
console.log(`wrote ${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB`);
