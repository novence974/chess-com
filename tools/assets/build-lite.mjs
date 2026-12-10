#!/usr/bin/env node
/**
 * Builds the mobile ("lite") model of a piece-set pack from its full model:
 * every piece mesh is simplified to a triangle budget (normal maps keep the carved detail),
 * the board mesh is dropped (the app draws its boards procedurally), and textures are capped.
 *   node tools/assets/build-lite.mjs <pack/set.glb> <pack/set-lite.glb>
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplifyPrimitive, weld, prune, textureCompress, reorder, meshopt, dedup } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';

await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const [input, output] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.simplifier': MeshoptSimplifier, 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const doc = await io.read(input);
// Triangle budget per piece mesh (a pawn is drawn 16 times, so it gets the least).
const BUDGET = { King: 2600, Queen: 2400, Bishop: 2200, Castle: 1800, Knight: 2400, Pawn_Body: 1300, Pawn_Top: 500 };
await doc.transform(weld());
for (const node of doc.getRoot().listNodes()) {
  if (/^Chessboard/.test(node.getName())) { node.setMesh(null); node.detach?.(); }
}
for (const mesh of doc.getRoot().listMeshes()) {
  const key = Object.keys(BUDGET).sort((a, b) => b.length - a.length).find((k) => mesh.getName().startsWith(k));
  if (!key) continue;
  for (const prim of mesh.listPrimitives()) {
    const tris = (prim.getIndices()?.getCount() ?? 0) / 3;
    const ratio = Math.min(1, BUDGET[key] / tris);
    if (ratio < 1) simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: 0.01, lockBorder: false });
    console.log(mesh.getName(), tris, '->', (prim.getIndices()?.getCount() ?? 0) / 3);
  }
}
await doc.transform(
  prune(), dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 80, resize: [512, 512] }),
  reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);
console.log(`wrote ${output}: ${(statSync(output).size / 1e6).toFixed(2)} MB`);
