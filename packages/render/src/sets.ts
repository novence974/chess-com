/**
 * Piece-set finishes. One carved Staunton model, many finishes: each finish rewrites
 * the PBR materials of the white and black pieces (colour, grain, metal, roughness)
 * while the normal maps keep the carving. Switching costs no download.
 * Every finish keeps a strong light/dark luminance gap for instant figure-ground reading.
 */
import type { Scene } from '@babylonjs/core/scene.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture.js';
import { canvasTexture, drawWood, drawMarble, WOODS, MARBLES, type WoodTone, type MarbleTone } from './textures.js';
import type { SurfaceSound } from './boards.js';

interface SideFinish {
  color: string;
  grain?: { kind: 'wood'; tone: WoodTone } | { kind: 'marble'; tone: MarbleTone };
  metallic: number;
  roughness: number;
  clearCoat?: number;
}

export interface PieceFinish {
  id: string;
  name: string;
  description: string;
  /** null = the model's own materials. */
  w: SideFinish | null;
  b: SideFinish | null;
  /** How the base of a piece sounds on a board: felt-padded wood, stone, metal. */
  body: 'wood' | 'stone' | 'metal' | 'plastic';
  swatch: [string, string];
}

export const FINISHES: readonly PieceFinish[] = [
  { id: 'heirloom', name: 'رخام وذهب', description: 'الطقم الأصلي: عاج ورخام أخضر مطعّم بالذهب', w: null, b: null, body: 'stone', swatch: ['#ece4d0', '#2c3b36'] },
  {
    id: 'boxwood', name: 'بقس وأبنوس', description: 'طقم Staunton الخشبي الثقيل كما في البطولات الرسمية',
    w: { color: '#ffffff', grain: { kind: 'wood', tone: { ...WOODS.boxwood, figure: 0.35 } }, metallic: 0, roughness: 0.36, clearCoat: 0.35 },
    b: { color: '#ffffff', grain: { kind: 'wood', tone: { ...WOODS.ebony, figure: 0.3 } }, metallic: 0, roughness: 0.3, clearCoat: 0.5 },
    body: 'wood', swatch: ['#e8cf98', '#1d1512'],
  },
  {
    id: 'alabaster', name: 'مرمر وأونيكس', description: 'حجر أبيض شفيف مقابل أونيكس أسود مصقول',
    w: { color: '#ffffff', grain: { kind: 'marble', tone: MARBLES.carrara }, metallic: 0, roughness: 0.16 },
    b: { color: '#ffffff', grain: { kind: 'marble', tone: MARBLES.nero }, metallic: 0, roughness: 0.12 },
    body: 'stone', swatch: ['#ece9e4', '#17171a'],
  },
  {
    id: 'brass', name: 'نحاس وبرونز', description: 'معدن ثقيل: نحاس لامع مقابل برونز معتّق داكن',
    w: { color: '#e3c27a', metallic: 1, roughness: 0.24 },
    b: { color: '#3a2c22', metallic: 1, roughness: 0.38 },
    body: 'metal', swatch: ['#e3c27a', '#3a2c22'],
  },
  {
    id: 'club', name: 'نادي حديث', description: 'قطع بطولة خفيفة مطفأة، أوضح ما يكون تحت ضغط الوقت',
    w: { color: '#efe8d8', metallic: 0, roughness: 0.48 },
    b: { color: '#1b1a19', metallic: 0, roughness: 0.46 },
    body: 'plastic', swatch: ['#efe8d8', '#1b1a19'],
  },
];

export function finishById(id: string): PieceFinish { return FINISHES.find((f) => f.id === id) ?? FINISHES[0]!; }

interface Saved {
  albedoTexture: BaseTexture | null; metallicTexture: BaseTexture | null; albedoColor: Color3;
  metallic: number | null; roughness: number | null; refraction: boolean; cc: boolean; ccI: number;
  useAO: boolean; useRough: boolean; useMetal: boolean;
}

/** Applies finishes to a pack's piece materials, remembering the originals. */
export class FinishManager {
  private saved = new Map<PBRMaterial, Saved>();
  private grainTex = new Map<string, BaseTexture>();
  current = 'heirloom';

  constructor(private scene: Scene, private materials: PBRMaterial[], private highQuality: () => boolean, private varnish: () => boolean = () => false) {
    for (const m of materials) {
      this.saved.set(m, {
        albedoTexture: m.albedoTexture, metallicTexture: m.metallicTexture, albedoColor: m.albedoColor.clone(),
        metallic: m.metallic, roughness: m.roughness, refraction: m.subSurface.isRefractionEnabled,
        cc: m.clearCoat.isEnabled, ccI: m.clearCoat.intensity,
        useAO: m.useAmbientOcclusionFromMetallicTextureRed, useRough: m.useRoughnessFromMetallicTextureGreen, useMetal: m.useMetallnessFromMetallicTextureBlue,
      });
    }
  }

  private grain(side: SideFinish): BaseTexture | null {
    const g = side.grain;
    if (!g) return null;
    const key = JSON.stringify(g);
    let t = this.grainTex.get(key);
    if (!t) {
      t = canvasTexture(this.scene, 512, 512, (ctx, w, h) => {
        if (g.kind === 'wood') drawWood(ctx, 0, 0, w, h, g.tone, 77, 1.6);
        else drawMarble(ctx, 0, 0, w, h, g.tone, 91);
      }, { name: `grain_${this.grainTex.size}` });
      this.grainTex.set(key, t);
    }
    return t;
  }

  apply(f: PieceFinish): void {
    this.current = f.id;
    for (const m of this.materials) {
      const o = this.saved.get(m)!;
      const white = /White/i.test(m.name);
      const side = white ? f.w : f.b;
      m.unfreeze();
      if (!side) {
        m.albedoTexture = o.albedoTexture; m.metallicTexture = o.metallicTexture; m.albedoColor = o.albedoColor.clone();
        m.metallic = o.metallic; m.roughness = o.roughness; m.subSurface.isRefractionEnabled = o.refraction && this.highQuality();
        m.clearCoat.isEnabled = o.cc; m.clearCoat.intensity = o.ccI;
        m.useAmbientOcclusionFromMetallicTextureRed = o.useAO; m.useRoughnessFromMetallicTextureGreen = o.useRough; m.useMetallnessFromMetallicTextureBlue = o.useMetal;
        continue;
      }
      // The model's metallic/roughness map paints gold trim; a finish owns the whole surface,
      // but keeps the map's red channel as ambient occlusion so the carving stays deep.
      m.albedoTexture = this.grain(side);
      m.albedoColor = Color3.FromHexString(side.color).toLinearSpace();
      m.metallicTexture = o.metallicTexture;
      m.useAmbientOcclusionFromMetallicTextureRed = true;
      m.useRoughnessFromMetallicTextureGreen = false;
      m.useMetallnessFromMetallicTextureBlue = false;
      m.metallic = side.metallic; m.roughness = side.roughness;
      m.subSurface.isRefractionEnabled = false;
      // Varnish is what makes wood read as wood: on every tier except the lowest.
      m.clearCoat.isEnabled = !!side.clearCoat && (this.highQuality() || this.varnish());
      m.clearCoat.intensity = side.clearCoat ?? 0; m.clearCoat.roughness = 0.1;
    }
  }

  /** Re-apply after a quality change (clear coat and glass are high-quality only). */
  refresh(): void { this.apply(finishById(this.current)); }
}

export type { SurfaceSound };
