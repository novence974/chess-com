#!/usr/bin/env node
/**
 * Asset pack builder: turns a source glTF/GLB into a mobile-ready pack.
 *   node tools/assets/build-pack.mjs <input.glb> <outDir> [--tex 1024] [--board-tex 2048] [--ratio 0.4]
 * Steps: dedup -> prune -> weld -> simplify (meshoptimizer) -> resize textures -> WebP -> quantize.
 * Output: <outDir>/set.glb (+ the pack.json written by hand per pack).
 * Meshopt/Draco geometry compression is deliberately not used yet: both need a
 * WASM decoder at runtime; quantization alone is decoded natively by Babylon.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, quantize, textureCompress, resample } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [input, outDir, ...rest] = process.argv.slice(2);
if (!input || !outDir) { console.error('usage: build-pack.mjs <input.glb> <outDir> [--tex N] [--board-tex N] [--ratio R]'); process.exit(1); }
const arg = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? Number(rest[i + 1]) : d; };
const TEX = arg('--tex', 1024), BOARD_TEX = arg('--board-tex', 2048), RATIO = arg('--ratio', 0.4);

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.simplifier': MeshoptSimplifier });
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
);

mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'set.glb');
await io.write(out, doc);
console.log(`wrote ${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB`);
