/**
 * Lazy Asset Packs. A pack is a folder with `pack.json` + a GLB. Piece sets and
 * environments for the store are packs, loaded on demand through this one path,
 * so swapping the free spike set for a commercial one changes no game code.
 */
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import type { Scene } from '@babylonjs/core/scene.js';
import type { AssetContainer } from '@babylonjs/core/assetContainer.js';
import '@babylonjs/loaders/glTF/index.js';

export type PieceCode = `${'w' | 'b'}${'p' | 'n' | 'b' | 'r' | 'q' | 'k'}`;

export interface PackManifest {
  id: string;
  name: string;
  version: number;
  kind: 'piece-set';
  model: string;
  /** Lighter model for phones (simplified pieces, smaller textures). */
  modelLite?: string;
  bytesLite?: number;
  /** Node name of the board mesh inside the model (optional: a set may ship pieces only). */
  boardNode?: string;
  /** Regex with groups (type)(color W|B)(index) matched against node names. */
  piecePattern: string;
  /** Maps the type group to a chess piece letter. */
  typeMap: Record<string, 'p' | 'n' | 'b' | 'r' | 'q' | 'k'>;
  /** Board frame in world units after loading (Babylon, left-handed, Y up). */
  board?: {
    squareSize: number;
    /** x,z of the centre of the 8x8 playing area. */
    center: [number, number];
    /** x,z direction from white's side to black's side. */
    forward: [number, number];
    mirrorFiles?: boolean;
    whiteYawDeg?: number;
    blackYawDeg?: number;
  };
  license: { name: string; url: string; attribution: string };
  bytes?: number;
}

export interface LoadedPack {
  manifest: PackManifest;
  container: AssetContainer;
}

export async function fetchManifest(baseUrl: string): Promise<PackManifest> {
  const res = await fetch(`${baseUrl}/pack.json`);
  if (!res.ok) throw new Error(`pack.json ${res.status}`);
  return (await res.json()) as PackManifest;
}

export async function loadPack(
  scene: Scene,
  baseUrl: string,
  onProgress?: (loaded: number, total: number) => void,
  lite = false,
): Promise<LoadedPack> {
  const manifest = await fetchManifest(baseUrl);
  const useLite = lite && !!manifest.modelLite;
  const file = useLite ? manifest.modelLite! : manifest.model;
  const bytes = useLite ? manifest.bytesLite : manifest.bytes;
  const container = await LoadAssetContainerAsync(`${baseUrl}/${file}`, scene, {
    onProgress: (e) => onProgress?.(e.loaded, e.lengthComputable ? e.total : bytes ?? 0),
  });
  return { manifest, container };
}
