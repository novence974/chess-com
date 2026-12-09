/**
 * Venues: the rooms around the table. Built entirely in code from boxes, lathes and
 * canvas textures with the lighting painted in (baked): room surfaces are unlit, so a
 * whole room costs a few dozen cheap draw calls and no real-time lights. Only the table,
 * board and pieces are lit (PBR, image-based light, one shadow-casting key light).
 */
import type { Scene } from '@babylonjs/core/scene.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import type { Material } from '@babylonjs/core/Materials/material.js';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture.js';
import type { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateLathe } from '@babylonjs/core/Meshes/Builders/latheBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import {
  canvasTexture, drawWood, drawParquet, drawGirih, drawRug, drawBookshelf, drawFelt, drawMarble, lightPool, vignette,
  verticalShade, WOODS, MARBLES, rng, mix, withAlpha, type Ctx,
} from './textures.js';

import { venueById, type VenueId, type VenueInfo } from './catalog.js';
import { kelvin, type StudioSpec, type RGB } from './cinema.js';

const K = (k: number, s = 1): Color3 => { const c = kelvin(k); return new Color3(c[0] * s, c[1] * s, c[2] * s); };
const tint = (k: number, s: number): RGB => { const c = kelvin(k); return [c[0] * s, c[1] * s, c[2] * s]; };
export { VENUES, venueById, type VenueId, type VenueInfo, type Ambience } from './catalog.js';

export interface VenueContext {
  scene: Scene;
  center: Vector3;
  fwd: Vector3;
  /** World Y of the table surface. */
  tableY: number;
  /** Texture detail multiplier: 1 desktop, 0.5 phones. */
  detail: number;
  /** Extra eye candy (light shafts etc.) on high quality. */
  rich: boolean;
}

export interface LightingPreset {
  keyDir: Vector3;
  keyColor: Color3;
  keyIntensity: number;
  envIntensity: number;
  envRotationY: number;
  exposure: number;
  contrast: number;
  clear: Color4;
  /** Procedural studio environment: what the polished surfaces reflect. */
  studio?: StudioSpec;
  /** Radius (m) of the key light's pool on the table: the board is the bright hero, the room falls away. */
  pool?: number;
  /** Back/rim light on the pieces only, so dark pieces always separate from dark squares. */
  rim?: { color: Color3; intensity: number };
  /** Soft front fill on the pieces only. */
  fill?: { color: Color3; intensity: number };
  /** Practical lamps in the scene that also light the table (venue-local positions). */
  practicals?: { p: Vector3; color: Color3; intensity: number; range: number }[];
  /** Vignette weight for this room. */
  vignette?: number;
}

export interface BuiltVenue {
  info: VenueInfo;
  lighting: LightingPreset;
  /** World positions for props the view places (clock). */
  clockSpot: Vector3;
  /** Called when the position changes (demo boards). */
  onPosition?(pieces: Map<string, string>): void;
  /** Player names for placards. */
  setNames?(white: string, black: string): void;
  dispose(): void;
}

// ------------------------------------------------------------------ builder kit

class Kit {
  root: TransformNode;
  private disposables: { dispose(): void }[] = [];
  constructor(readonly c: VenueContext, name: string) {
    this.root = new TransformNode(`venue_${name}`, c.scene);
    this.root.position = new Vector3(c.center.x, c.tableY, c.center.z);
    this.root.rotation.y = Math.atan2(c.fwd.x, c.fwd.z);
    this.root.computeWorldMatrix(true);
  }
  px(n: number) { return Math.max(64, Math.round(n * this.c.detail)); }
  track<T extends { dispose(): void }>(d: T): T { this.disposables.push(d); return d; }
  tex(w: number, h: number, draw: (ctx: Ctx, w: number, h: number) => void, wrap = true): DynamicTexture {
    return this.track(canvasTexture(this.c.scene, this.px(w), this.px(h), draw, { wrap }));
  }
  /** Unlit material: the texture already holds the light. */
  unlit(t: BaseTexture | string, opts: { alpha?: number; additive?: boolean; uv?: [number, number] } = {}): StandardMaterial {
    const m = this.track(new StandardMaterial('unlit', this.c.scene));
    m.disableLighting = true; m.diffuseColor = Color3.Black(); m.specularColor = Color3.Black();
    if (typeof t === 'string') m.emissiveColor = Color3.FromHexString(t);
    else {
      // Babylon adds emissiveColor to the emissive texture: keep it black so the texture is the colour.
      m.emissiveTexture = t; m.emissiveColor = Color3.Black();
      if (opts.uv) { (t as DynamicTexture).uScale = opts.uv[0]; (t as DynamicTexture).vScale = opts.uv[1]; }
    }
    if (opts.alpha != null) { m.alpha = opts.alpha; }
    if (opts.additive) { m.alphaMode = 1; m.disableDepthWrite = true; if (typeof t !== 'string') { m.opacityTexture = t; } }
    m.fogEnabled = false;
    return m;
  }
  pbr(color: string, rough: number, metal = 0, tex?: BaseTexture): PBRMaterial {
    const m = this.track(new PBRMaterial('pbr', this.c.scene));
    m.albedoColor = Color3.FromHexString(color).toLinearSpace(); m.roughness = rough; m.metallic = metal;
    if (tex) m.albedoTexture = tex;
    return m;
  }
  glow(color: string, power = 1): StandardMaterial {
    const m = this.unlit(color);
    m.emissiveColor = Color3.FromHexString(color).scale(power);
    return m;
  }
  private add<T extends Mesh>(m: T, mat: Material, p: [number, number, number], rotY = 0, rotX = 0): T {
    m.parent = this.root; m.position.set(p[0], p[1], p[2]); m.rotation.y = rotY; m.rotation.x = rotX;
    m.material = mat; m.isPickable = false;
    m.computeWorldMatrix(true); m.freezeWorldMatrix();
    this.track(m);
    return m;
  }
  box(w: number, h: number, d: number, mat: Material, p: [number, number, number], rotY = 0): Mesh {
    return this.add(CreateBox('b', { width: w, height: h, depth: d }, this.c.scene), mat, p, rotY);
  }
  /** A wall facing the room centre. side: 'n' (+z), 's' (-z), 'e' (+x), 'w' (-x). */
  wall(side: 'n' | 's' | 'e' | 'w', width: number, height: number, dist: number, floorY: number, mat: Material): Mesh {
    const rot = { n: 0, s: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 }[side];
    const p: [number, number, number] = side === 'n' ? [0, floorY + height / 2, dist] : side === 's' ? [0, floorY + height / 2, -dist]
      : side === 'e' ? [dist, floorY + height / 2, 0] : [-dist, floorY + height / 2, 0];
    return this.add(CreatePlane('wall', { width, height }, this.c.scene), mat, p, rot);
  }
  plane(w: number, h: number, mat: Material, p: [number, number, number], rotY = 0, rotX = 0): Mesh {
    return this.add(CreatePlane('p', { width: w, height: h }, this.c.scene), mat, p, rotY, rotX);
  }
  floor(w: number, d: number, y: number, mat: Material, rotY = 0): Mesh {
    return this.add(CreateGround('floor', { width: w, height: d }, this.c.scene), mat, [0, y, 0], rotY);
  }
  ceiling(w: number, d: number, y: number, mat: Material): Mesh { return this.plane(w, d, mat, [0, y, 0], 0, -Math.PI / 2); }
  cyl(h: number, dt: number, db: number, mat: Material, p: [number, number, number], tess = 24): Mesh {
    return this.add(CreateCylinder('c', { height: h, diameterTop: dt, diameterBottom: db, tessellation: tess }, this.c.scene), mat, p);
  }
  /** Lathe from a profile of [radius, height] pairs. */
  lathe(profile: [number, number][], mat: Material, p: [number, number, number], tess = 28): Mesh {
    const shape = profile.map(([r, y]) => new Vector3(r, y, 0));
    return this.add(CreateLathe('l', { shape, tessellation: tess, closed: true }, this.c.scene), mat, p);
  }
  sphere(d: number, mat: Material, p: [number, number, number]): Mesh {
    return this.add(CreateSphere('s', { diameter: d, segments: 12 }, this.c.scene), mat, p);
  }
  /** Table with top, apron and legs; the top receives the piece shadows. */
  table(w: number, d: number, topMat: Material, legMat: Material, floorY: number, thick = 0.045): Mesh {
    const top = this.box(w, thick, d, topMat, [0, -thick / 2 - 0.0002, 0]);
    top.receiveShadows = true; top.isPickable = true; top.metadata = { table: true };
    this.box(w - 0.12, 0.09, d - 0.12, legMat, [0, -thick - 0.045, 0]);
    const lh = -floorY - thick - 0.02;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(0.06, lh, 0.06, legMat, [sx * (w / 2 - 0.09), floorY + lh / 2, sz * (d / 2 - 0.09)]);
    return top;
  }
  dispose(): void { for (const d of this.disposables.reverse()) d.dispose(); this.root.dispose(); }
}

const FLOOR = -0.76;

// ------------------------------------------------------------------ shared props

function teaGlass(k: Kit, p: [number, number, number]) {
  // Istikan: waisted glass with amber tea, on a small saucer.
  const glass = k.pbr('#ffffff', 0.05);
  glass.alpha = 0.28; glass.indexOfRefraction = 1.5; glass.environmentIntensity = 1.4;
  const tea = k.pbr('#7a2a08', 0.08);
  tea.alpha = 0.85;
  k.lathe([[0.034, 0], [0.04, 0.003], [0.04, 0.006]], k.pbr('#efe9dc', 0.3), p);
  k.lathe([[0, 0.007], [0.019, 0.007], [0.016, 0.03], [0.022, 0.06], [0.0, 0.06]], tea, p);
  k.lathe([[0.017, 0.006], [0.021, 0.006], [0.017, 0.032], [0.025, 0.075], [0.0235, 0.075], [0.0155, 0.032], [0.0, 0.009]], glass, p);
}

function namePlate(k: Kit, text: string, p: [number, number, number], rotY: number, color = '#f1ece0', ink = '#1b1b1b'): { set(t: string): void } {
  let t = text;
  const tex = k.tex(512, 128, () => undefined, false);
  const draw = () => {
    const ctx = tex.getContext() as unknown as Ctx;
    const w = tex.getSize().width, h = tex.getSize().height;
    ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = ink; ctx.font = `600 ${Math.round(h * 0.46)}px "IBM Plex Sans Arabic", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    ctx.fillText(t, w / 2, h * 0.54);
    tex.update(false);
  };
  draw();
  const m = k.unlit(tex);
  tex.level = 0.85;
  // A tent card: two faces leaning on each other.
  k.plane(0.16, 0.045, m, [p[0], p[1] + 0.021, p[2]], rotY, -0.35);
  return { set(n: string) { t = n; draw(); } };
}

/** A simple armchair from boxes. */
function armchair(k: Kit, mat: Material, p: [number, number, number], rotY: number) {
  const g = new TransformNode('chair', k.c.scene); g.parent = k.root; g.position.set(...p); g.rotation.y = rotY;
  const parts = [k.box(0.8, 0.42, 0.75, mat, [0, FLOOR + 0.21, 0]), k.box(0.8, 0.6, 0.16, mat, [0, FLOOR + 0.7, -0.32]),
    k.box(0.14, 0.28, 0.75, mat, [-0.36, FLOOR + 0.55, 0]), k.box(0.14, 0.28, 0.75, mat, [0.36, FLOOR + 0.55, 0])];
  for (const part of parts) { part.unfreezeWorldMatrix(); part.parent = g; part.computeWorldMatrix(true); part.freezeWorldMatrix(); }
  k.track(g);
}

// ------------------------------------------------------------------ venues

function buildStudy(k: Kit): BuiltVenue {
  const R = 3.2, H = 3;
  // Floor: herringbone oak with the lamp's warm pool and dark corners painted in.
  const floorTex = k.tex(1024, 1024, (ctx, w, h) => {
    drawParquet(ctx, w, h, WOODS.oak, 5, 60 * (w / 1024));
    // Kept dark and low-contrast: nothing below the table may compete with the 64 squares.
    ctx.fillStyle = 'rgba(24,11,3,.68)'; ctx.fillRect(0, 0, w, h);
    lightPool(ctx, w * 0.42, h * 0.46, w * 0.38, '#ffb050', 0.18);
    vignette(ctx, w, h, 0.9);
  });
  k.floor(R * 2, R * 2, FLOOR, k.unlit(floorTex));
  const rugTex = k.tex(512, 768, (ctx, w, h) => { drawRug(ctx, w, h, 9, '#5a1e18', '#16263c', '#b88a3c'); lightPool(ctx, w * 0.45, h * 0.45, w * 0.7, '#ffb050', 0.18); vignette(ctx, w, h, 0.5); });
  k.floor(3, 2.2, FLOOR + 0.004, k.unlit(rugTex), Math.PI / 2);

  // Walls: deep green paper above walnut wainscot, lamp glow painted on the far wall.
  const wallTex = (seed: number, glowX: number) => k.tex(1024, 512, (ctx, w, h) => {
    ctx.fillStyle = '#233a30'; ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    ctx.strokeStyle = 'rgba(201,162,74,.10)'; ctx.lineWidth = 2;
    for (let x = 0; x < w; x += w / 24) { ctx.beginPath(); ctx.moveTo(x + r() * 2, 0); ctx.lineTo(x, h * 0.62); ctx.stroke(); }
    drawWood(ctx, 0, h * 0.62, w, h * 0.38, WOODS.walnut, seed, 1.4);
    ctx.fillStyle = '#1a0f07'; ctx.fillRect(0, h * 0.6, w, h * 0.025);
    for (let x = w / 12; x < w; x += w / 6) { ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.strokeRect(x - w / 16, h * 0.68, w / 8, h * 0.25); }
    verticalShade(ctx, w, h, 0.6, 0.5);
    if (glowX >= 0) lightPool(ctx, w * glowX, h * 0.55, w * 0.35, '#ffae55', 0.3);
    vignette(ctx, w, h, 0.4);
  });
  const shelfTex = (seed: number) => k.tex(768, 1024, (ctx, w, h) => { drawBookshelf(ctx, w, h, seed, WOODS.walnut, 7); verticalShade(ctx, w, h, 0.55, 0.35); lightPool(ctx, w * 0.5, h * 0.55, w * 0.6, '#ffae55', 0.2); vignette(ctx, w, h, 0.45); });
  k.wall('n', R * 2, H, R, FLOOR, k.unlit(wallTex(1, 0.5)));
  k.wall('s', R * 2, H, R, FLOOR, k.unlit(wallTex(2, -1)));
  k.wall('e', R * 2, H, R, FLOOR, k.unlit(wallTex(3, 0.5)));
  k.wall('w', R * 2, H, R, FLOOR, k.unlit(wallTex(4, -1)));
  const walnutDark = k.unlit('#1d1108');
  const walnutMid = k.unlit('#2e1b0d');

  // North wall: a stone fireplace with a low fire, built-in bookcases either side, a painting above.
  const stoneTex = k.tex(512, 512, (ctx, w, h) => {
    drawMarble(ctx, 0, 0, w, h, { ...MARBLES.travertine, base: '#8a7a64' }, 77);
    ctx.fillStyle = 'rgba(20,10,4,.45)'; ctx.fillRect(0, 0, w, h);
    lightPool(ctx, w * 0.5, h * 0.85, w * 0.6, '#ff9a40', 0.35); vignette(ctx, w, h, 0.4);
  });
  const stone = k.unlit(stoneTex);
  k.box(1.7, 1.2, 0.32, stone, [0, FLOOR + 0.6, R - 0.16]);
  k.box(1.95, 0.08, 0.42, walnutDark, [0, FLOOR + 1.24, R - 0.2]); // mantel
  const fireTex = k.tex(256, 192, (ctx, w, h) => {
    ctx.fillStyle = '#080402'; ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h * 0.95, 4, w / 2, h * 0.9, w * 0.6);
    g.addColorStop(0, 'rgba(255,220,140,1)'); g.addColorStop(0.25, 'rgba(255,140,40,.9)'); g.addColorStop(0.6, 'rgba(160,40,10,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const r = rng(9);
    for (let i = 0; i < 14; i++) {
      const x = w * (0.2 + r() * 0.6), hh = h * (0.25 + r() * 0.45);
      const fg = ctx.createLinearGradient(0, h, 0, h - hh);
      fg.addColorStop(0, 'rgba(255,200,90,.85)'); fg.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.moveTo(x - 10, h); ctx.quadraticCurveTo(x - 4, h - hh * 0.6, x, h - hh); ctx.quadraticCurveTo(x + 5, h - hh * 0.5, x + 10, h); ctx.fill();
    }
    ctx.fillStyle = '#1a0c05'; ctx.fillRect(w * 0.15, h * 0.88, w * 0.7, h * 0.06);
  }, false);
  k.plane(0.9, 0.62, k.unlit(fireTex), [0, FLOOR + 0.36, R - 0.325]);
  k.box(1.05, 0.08, 0.06, walnutDark, [0, FLOOR + 0.7, R - 0.33]);
  // Warm glow spilling on the floor in front of the hearth.
  const hearthGlow = k.tex(256, 256, (ctx, w, h) => { const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(255,140,50,.35)'); g.addColorStop(1, 'rgba(255,140,50,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }, false);
  k.plane(2.2, 1.4, k.unlit(hearthGlow, { additive: true }), [0, FLOOR + 0.006, R - 0.9], 0, Math.PI / 2);
  for (const sx of [-1, 1]) {
    k.plane(1.15, 2.55, k.unlit(shelfTex(4 + sx)), [sx * 1.62, FLOOR + 1.3, R - 0.05]);
    k.box(0.08, 2.65, 0.3, walnutMid, [sx * 2.23, FLOOR + 1.32, R - 0.16]);
    k.box(0.08, 2.65, 0.3, walnutMid, [sx * 1.01, FLOOR + 1.32, R - 0.16]);
    k.box(1.3, 0.1, 0.32, walnutMid, [sx * 1.62, FLOOR + 2.65, R - 0.16]);
    // Brass sconce with its pool of light on the wall.
    const glowTex = k.tex(256, 256, (ctx, w, h) => { const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(255,190,110,.5)'); g.addColorStop(1, 'rgba(255,190,110,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }, false);
    k.plane(0.9, 0.9, k.unlit(glowTex, { additive: true }), [sx * 0.72, FLOOR + 1.95, R - 0.03]);
    k.lathe([[0, 0], [0.05, 0.02], [0.07, 0.12], [0, 0.12]], k.glow('#ffd59a', 1.2), [sx * 0.72, FLOOR + 1.88, R - 0.1], 12);
  }
  // Painting above the mantel: a desert dusk in oils, gilt frame.
  const paintTex = k.tex(512, 320, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2b3350'); g.addColorStop(0.45, '#b2683a'); g.addColorStop(0.62, '#e0a55c'); g.addColorStop(1, '#5a3418');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#4a2810';
    ctx.beginPath(); ctx.moveTo(0, h * 0.72); ctx.quadraticCurveTo(w * 0.3, h * 0.55, w * 0.55, h * 0.7); ctx.quadraticCurveTo(w * 0.8, h * 0.82, w, h * 0.66); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.fill();
    ctx.fillStyle = '#2a160a'; // a caravan on the dune line
    for (let i = 0; i < 4; i++) { const x = w * (0.32 + i * 0.05); ctx.fillRect(x, h * 0.64 - i, 10, 8); ctx.fillRect(x + 7, h * 0.6 - i, 3, 6); }
    ctx.fillStyle = 'rgba(255,240,200,.85)'; ctx.beginPath(); ctx.arc(w * 0.76, h * 0.38, 10, 0, Math.PI * 2); ctx.fill();
    vignette(ctx, w, h, 0.5);
  }, false);
  k.box(1.32, 0.86, 0.04, k.pbr('#b88a3c', 0.35, 1), [0, FLOOR + 1.85, R - 0.06]);
  k.plane(1.2, 0.74, k.unlit(paintTex), [0, FLOOR + 1.85, R - 0.085]);

  // Ceiling: dark coffered wood with beams, so the room closes above the lamp light.
  const ceilTex = k.tex(512, 512, (ctx, w, h) => { drawWood(ctx, 0, 0, w, h, WOODS.walnut, 33, 1); ctx.fillStyle = 'rgba(10,5,2,.72)'; ctx.fillRect(0, 0, w, h); lightPool(ctx, w * 0.42, h * 0.5, w * 0.35, '#ffae55', 0.12); vignette(ctx, w, h, 0.8); });
  k.ceiling(R * 2, R * 2, FLOOR + H, k.unlit(ceilTex));
  for (const z of [-1.6, 0, 1.6]) k.box(R * 2, 0.16, 0.18, walnutDark, [0, FLOOR + H - 0.08, z]);

  // South wall: a doorway onto a dim corridor gives the room depth behind the camera when it turns.
  const doorTex = k.tex(256, 512, (ctx, w, h) => { const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0705'); g.addColorStop(1, '#22160c'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); lightPool(ctx, w * 0.5, h * 0.3, w * 0.4, '#ffcf80', 0.15); }, false);
  k.plane(1.0, 2.1, k.unlit(doorTex), [0.9, FLOOR + 1.05, -R + 0.02], Math.PI);
  k.box(1.16, 0.08, 0.08, walnutDark, [0.9, FLOOR + 2.12, -R + 0.04]);
  for (const sx of [-1, 1]) k.box(0.08, 2.15, 0.08, walnutDark, [0.9 + sx * 0.54, FLOOR + 1.07, -R + 0.04]);

  // Window on the west wall: dusk sky behind mullions.
  const winTex = k.tex(512, 640, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#1b2a4a'); g.addColorStop(0.55, '#5b4a6a'); g.addColorStop(0.8, '#d98a4a'); g.addColorStop(1, '#3a2418');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#120a05';
    for (let i = 0; i < 18; i++) { const x = (i / 18) * w; ctx.fillRect(x, h * (0.78 + Math.sin(i * 1.7) * 0.05), w / 18 + 1, h); }
    ctx.fillStyle = '#2a1a0e'; ctx.fillRect(w / 2 - 6, 0, 12, h); ctx.fillRect(0, h * 0.45 - 6, w, 12);
    ctx.lineWidth = 22; ctx.strokeStyle = '#2a1a0e'; ctx.strokeRect(0, 0, w, h);
  }, false);
  k.plane(1.2, 1.5, k.unlit(winTex), [-R + 0.02, FLOOR + 1.6, 0.6], -Math.PI / 2);
  // Heavy curtains framing the window.
  const drapeTex = k.tex(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#4a1712'; ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { const g = ctx.createLinearGradient(x, 0, x + 16, 0); g.addColorStop(0, 'rgba(0,0,0,.35)'); g.addColorStop(0.5, 'rgba(255,200,150,.08)'); g.addColorStop(1, 'rgba(0,0,0,.35)'); ctx.fillStyle = g; ctx.fillRect(x, 0, 16, h); }
    verticalShade(ctx, w, h, 0.4, 0.5);
  }, false);
  for (const dz of [-0.95, 0.95]) k.plane(0.45, 2.3, k.unlit(drapeTex), [-R + 0.06, FLOOR + 1.3, 0.6 + dz * 0.85], -Math.PI / 2);
  k.box(0.035, 0.035, 2.4, k.pbr('#b88a3c', 0.3, 1), [-R + 0.1, FLOOR + 2.48, 0.6]);
  // Reading corner: leather armchair and a floor lamp glowing beside the window.
  armchair(k, k.unlit('#3a1a0e'), [-2.2, 0, -1.6], 0.7);
  k.cyl(1.5, 0.025, 0.025, k.pbr('#b88a3c', 0.3, 1), [-2.75, FLOOR + 0.75, -2.3], 8);
  k.lathe([[0.16, 0], [0.11, 0.26], [0, 0.26]], k.glow('#f2c98a', 1.15), [-2.75, FLOOR + 1.42, -2.3], 16);
  const lampPool = k.tex(256, 256, (ctx, w, h) => { const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(255,200,120,.4)'); g.addColorStop(1, 'rgba(255,200,120,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }, false);
  k.plane(1.6, 1.6, k.unlit(lampPool, { additive: true }), [-2.6, FLOOR + 0.007, -2.1], 0, Math.PI / 2);
  // East wall: a low cabinet with a globe and a potted palm.
  k.box(0.45, 0.85, 1.4, k.unlit('#2a170b'), [R - 0.25, FLOOR + 0.43, 1.3]);
  const globeTex = k.tex(256, 128, (ctx, w, h) => { ctx.fillStyle = '#c9b48a'; ctx.fillRect(0, 0, w, h); const r = rng(5); ctx.fillStyle = '#6a7a4a'; for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.ellipse(r() * w, h * (0.2 + r() * 0.6), 12 + r() * 26, 8 + r() * 16, r() * 3, 0, Math.PI * 2); ctx.fill(); } });
  k.sphere(0.32, k.pbr('#ffffff', 0.4, 0, globeTex), [R - 0.25, FLOOR + 1.08, 1.0]);
  k.cyl(0.2, 0.03, 0.08, k.pbr('#b88a3c', 0.3, 1), [R - 0.25, FLOOR + 0.92, 1.0], 12);
  k.cyl(0.32, 0.26, 0.2, k.unlit('#5a2e1a'), [R - 0.3, FLOOR + 0.16, -1.9], 16);
  const leaf = k.unlit('#1f3a22');
  for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; k.sphere(0.32, leaf, [R - 0.3 + Math.cos(a) * 0.18, FLOOR + 0.62 + (i % 3) * 0.12, -1.9 + Math.sin(a) * 0.18]); }
  // Framed calligraphy on the east wall.
  const callTex = k.tex(768, 384, (ctx, w, h) => {
    ctx.fillStyle = '#efe3c6'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b88a3c'; ctx.lineWidth = 10; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#2a1608'; ctx.font = `600 ${Math.round(h * 0.3)}px "Reem Kufi", "IBM Plex Sans Arabic", serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    ctx.fillText('الصبر مفتاح الفرج', w / 2, h * 0.52);
    vignette(ctx, w, h, 0.35);
  }, false);
  k.plane(1.1, 0.55, k.unlit(callTex), [R - 0.03, FLOOR + 1.75, -0.2], Math.PI / 2);
  k.box(0.06, 0.62, 1.18, k.unlit('#1d1108'), [R - 0.01, FLOOR + 1.75, -0.2]);

  // Table and props.
  const topTex = k.tex(1024, 768, (ctx, w, h) => drawWood(ctx, 0, 0, w, h, WOODS.walnut, 21, 2));
  k.table(1.3, 0.95, k.pbr('#ffffff', 0.38, 0, topTex), k.pbr('#2a1709', 0.5), FLOOR);
  // Desk lamp: brass foot, arm, green-gold shade, glowing bulb.
  const brass = k.pbr('#c89b4a', 0.28, 1);
  const lp: [number, number, number] = [-0.5, 0, 0.32];
  k.lathe([[0.075, 0], [0.07, 0.015], [0.02, 0.025], [0, 0.025]], brass, lp);
  k.cyl(0.36, 0.012, 0.012, brass, [lp[0], 0.2, lp[2]], 12);
  k.lathe([[0.03, 0], [0.11, -0.09], [0.115, -0.095], [0.0, -0.002]], k.pbr('#20402e', 0.35, 0.3), [lp[0], 0.43, lp[2]]);
  k.sphere(0.04, k.glow('#fff1c8', 1.6), [lp[0], 0.37, lp[2]]);
  teaGlass(k, [-0.47, 0, -0.33]);

  return {
    info: venueById('study'),
    lighting: {
      keyDir: new Vector3(0.5, -0.75, -0.35).normalize(), keyColor: K(4000), keyIntensity: 3.3,
      envIntensity: 1.0, envRotationY: 1.2, exposure: 1.12, contrast: 1.22, clear: new Color4(0.05, 0.035, 0.025, 1),
      pool: 0.62, rim: { color: K(3600), intensity: 1.1 }, vignette: 2.4,
      practicals: [{ p: new Vector3(-0.5, 0.36, 0.32), color: K(2600), intensity: 0.55, range: 1.1 }],
      studio: {
        wall: tint(3300, 0.13), floor: tint(3000, 0.07), ceiling: tint(3200, 0.05),
        panels: [
          { az: 0, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 3.14, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 0, el: 1.25, w: 0.5, h: 0.3, color: tint(3000, 1), power: 9 },
          { az: -1.7, el: 0.35, w: 0.1, h: 0.5, color: tint(3200, 1), power: 2.6 },
          { az: 1.5, el: 0.4, w: 0.1, h: 0.45, color: tint(3000, 1), power: 1.6 },
          { az: 3.0, el: 0.02, w: 0.32, h: 0.12, color: tint(1900, 1), power: 1.4 },
          { az: 0.9, el: 0.25, w: 0.28, h: 0.3, color: tint(7500, 1), power: 0.25 },
        ],
      },
    },
    clockSpot: new Vector3(0.48, 0, 0.02),
    dispose: () => k.dispose(),
  };
}

function buildMajlis(k: Kit): BuiltVenue {
  const R = 3.6, H = 3.6;
  const floorTex = k.tex(1024, 1024, (ctx, w, h) => {
    const tile = w / 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      drawMarble(ctx, x * tile, y * tile, tile, tile, (x + y) % 2 ? MARBLES.travertine : { ...MARBLES.travertine, base: '#cdb68f' }, 100 + y * 8 + x);
    }
    ctx.strokeStyle = 'rgba(60,40,20,.5)'; ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) { ctx.beginPath(); ctx.moveTo(i * tile, 0); ctx.lineTo(i * tile, h); ctx.moveTo(0, i * tile); ctx.lineTo(w, i * tile); ctx.stroke(); }
    ctx.fillStyle = 'rgba(40,20,8,.45)'; ctx.fillRect(0, 0, w, h);
    lightPool(ctx, w / 2, h / 2, w * 0.45, '#ffc070', 0.22);
    vignette(ctx, w, h, 0.8);
  });
  k.floor(R * 2, R * 2, FLOOR, k.unlit(floorTex, { uv: [2, 2] }));
  const rugTex = k.tex(768, 1024, (ctx, w, h) => { drawRug(ctx, w, h, 31); lightPool(ctx, w / 2, h / 2, w * 0.6, '#ffc070', 0.16); vignette(ctx, w, h, 0.45); });
  k.floor(3.4, 2.6, FLOOR + 0.004, k.unlit(rugTex), Math.PI / 2);

  // Walls: pointed arches with mashrabiya screens, a girih frieze, gilded trim, lantern glow.
  const wallTex = (seed: number) => k.tex(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#e0cfa8'; ctx.fillRect(0, 0, w, h);
    drawGirih(ctx, w, h * 0.2, w / 10, '#1d2a4a', '#c9a24a', '#2e5a7a', 2.5);
    ctx.fillStyle = '#c9a24a'; ctx.fillRect(0, h * 0.2, w, h * 0.012);
    const arches = 3;
    for (let i = 0; i < arches; i++) {
      const cx = (i + 0.5) * (w / arches), aw = w / arches * 0.62, top = h * 0.3, bottom = h * 0.92;
      const path = () => {
        ctx.beginPath(); ctx.moveTo(cx - aw / 2, bottom); ctx.lineTo(cx - aw / 2, top + aw * 0.55);
        ctx.quadraticCurveTo(cx - aw / 2, top + aw * 0.05, cx, top); ctx.quadraticCurveTo(cx + aw / 2, top + aw * 0.05, cx + aw / 2, top + aw * 0.55);
        ctx.lineTo(cx + aw / 2, bottom); ctx.closePath();
      };
      ctx.save(); path(); ctx.clip();
      ctx.fillStyle = '#3a2412'; ctx.fillRect(0, 0, w, h);
      // Mashrabiya lattice.
      ctx.strokeStyle = 'rgba(210,160,90,.55)'; ctx.lineWidth = 3;
      const step = aw / 9;
      for (let x = cx - aw; x < cx + aw; x += step) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + aw, bottom); ctx.moveTo(x + aw, top); ctx.lineTo(x, bottom); ctx.stroke(); }
      const g = ctx.createRadialGradient(cx, (top + bottom) / 2, 0, cx, (top + bottom) / 2, aw);
      g.addColorStop(0, 'rgba(255,170,80,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.restore();
      path(); ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 10; ctx.stroke();
    }
    drawWood(ctx, 0, h * 0.92, w, h * 0.08, WOODS.mahogany, seed, 1.5);
    verticalShade(ctx, w, h, 0.55, 0.45);
    lightPool(ctx, w * 0.5, h * 0.45, w * 0.55, '#ffb060', 0.18);
    vignette(ctx, w, h, 0.35);
  });
  for (const [side, seed] of [['n', 1], ['s', 2], ['e', 3], ['w', 4]] as const) k.wall(side, R * 2, H, R, FLOOR, k.unlit(wallTex(seed)));
  const ceilTex = k.tex(512, 512, (ctx, w, h) => { drawGirih(ctx, w, h, w / 6, '#1a1410', '#8a6a2a', '#2a1f14', 2); vignette(ctx, w, h, 0.85); });
  k.ceiling(R * 2, R * 2, FLOOR + H, k.unlit(ceilTex, { uv: [2, 2] }));
  // Columns with gilded capitals in the corners.
  const stone = k.unlit('#cdb791');
  const gold = k.pbr('#c9a24a', 0.3, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (R - 0.35), z = sz * (R - 0.35);
    k.cyl(H - 0.4, 0.24, 0.26, stone, [x, FLOOR + (H - 0.4) / 2, z], 16);
    k.lathe([[0.13, 0], [0.2, 0.12], [0.22, 0.2], [0, 0.2]], gold, [x, FLOOR + H - 0.4, z], 16);
  }
  // Floor cushions along the walls.
  const cushion = k.unlit('#5a1a16');
  const back = k.unlit('#3a1210');
  for (const side of [-1, 1]) {
    k.box(0.7, 0.22, R * 1.6, cushion, [side * (R - 0.45), FLOOR + 0.11, 0]);
    k.box(0.2, 0.5, R * 1.6, back, [side * (R - 0.15), FLOOR + 0.35, 0]);
  }
  // Hanging lanterns with warm glass.
  const lanternGlass = k.glow('#ffb45a', 1.3);
  for (const [x, z] of [[-0.95, 0.75], [0.95, 0.75], [0, -1.3]] as const) {
    const y = 1.05;
    k.cyl(FLOOR + H - y - 0.25, 0.008, 0.008, gold, [x, (FLOOR + H + y + 0.25) / 2, z], 6);
    k.lathe([[0, 0.24], [0.04, 0.22], [0.09, 0.12], [0.1, 0.04], [0.05, 0], [0, 0]], lanternGlass, [x, y, z], 8);
    k.lathe([[0, 0.3], [0.03, 0.27], [0.1, 0.22], [0.11, 0.2], [0, 0.2]], gold, [x, y, z], 8);
  }

  // Ebony table with a mother-of-pearl girih border.
  const topTex = k.tex(1024, 768, (ctx, w, h) => {
    drawWood(ctx, 0, 0, w, h, WOODS.ebony, 41, 2);
    ctx.save(); ctx.globalAlpha = 0.75;
    const band = h * 0.08;
    for (const [x, y, bw, bh] of [[0, 0, w, band], [0, h - band, w, band], [0, 0, band, h], [w - band, 0, band, h]] as const) {
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, bw, bh); ctx.clip();
      drawGirih(ctx, w, h, band * 1.1, 'rgba(0,0,0,0)', '#e8e0d0', 'rgba(230,220,200,.35)', 2);
      ctx.restore();
    }
    ctx.restore();
  });
  k.table(1.35, 1.0, k.pbr('#ffffff', 0.42, 0, topTex), k.pbr('#1a0f08', 0.5), FLOOR);
  // Dallah (Arabic coffee pot) and finjan cups.
  const dp: [number, number, number] = [-0.5, 0, 0.3];
  k.lathe([[0.07, 0], [0.075, 0.02], [0.06, 0.08], [0.035, 0.13], [0.03, 0.17], [0.045, 0.19], [0.02, 0.24], [0.012, 0.27], [0, 0.28]], gold, dp, 24);
  const spout = k.cyl(0.13, 0.008, 0.016, gold, [dp[0] + 0.07, 0.13, dp[2]], 8);
  spout.unfreezeWorldMatrix(); spout.rotation.z = -0.9; spout.computeWorldMatrix(true); spout.freezeWorldMatrix();
  const porcelain = k.pbr('#f4efe4', 0.25);
  for (const [x, z] of [[-0.42, -0.34], [-0.36, -0.3]] as const) k.lathe([[0, 0], [0.016, 0], [0.024, 0.035], [0.021, 0.036], [0, 0.006]], porcelain, [x, 0, z], 16);

  return {
    info: venueById('majlis'),
    lighting: {
      keyDir: new Vector3(0.35, -0.85, -0.4).normalize(), keyColor: K(3800), keyIntensity: 3.0,
      envIntensity: 1.0, envRotationY: 2.4, exposure: 1.1, contrast: 1.2, clear: new Color4(0.08, 0.05, 0.03, 1),
      pool: 0.75, rim: { color: K(3000), intensity: 1.0 }, vignette: 2.1,
      studio: {
        wall: tint(3000, 0.16), floor: tint(3000, 0.09), ceiling: tint(2900, 0.06),
        panels: [
          { az: 0, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 3.14, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 0.3, el: 1.2, w: 0.55, h: 0.32, color: tint(3000, 1), power: 7 },
          { az: -0.8, el: 0.45, w: 0.06, h: 0.08, color: tint(2300, 1), power: 14, soft: 0.6 },
          { az: 0.8, el: 0.45, w: 0.06, h: 0.08, color: tint(2300, 1), power: 14, soft: 0.6 },
          { az: 3.1, el: 0.4, w: 0.06, h: 0.08, color: tint(2300, 1), power: 12, soft: 0.6 },
          { az: -1.9, el: 0.3, w: 0.12, h: 0.45, color: tint(2800, 1), power: 2.2 },
          { az: 1.9, el: 0.3, w: 0.12, h: 0.45, color: tint(2800, 1), power: 1.8 },
        ],
      },
    },
    clockSpot: new Vector3(0.5, 0, 0.02),
    dispose: () => k.dispose(),
  };
}

function buildHall(k: Kit): BuiltVenue {
  const R = 4.2, H = 4.5;
  const floorTex = k.tex(1024, 1024, (ctx, w, h) => {
    drawWood(ctx, 0, 0, w, h, { ...WOODS.walnut, base: '#24170f', light: '#3a281b', dark: '#0e0805' }, 3, 3);
    ctx.fillStyle = 'rgba(0,0,0,.35)'; for (let i = 0; i < 16; i++) ctx.fillRect(0, (i * h) / 16, w, 2);
    lightPool(ctx, w / 2, h / 2, w * 0.2, '#fff2dc', 0.5);
    vignette(ctx, w, h, 0.97);
  });
  k.floor(R * 2, R * 2, FLOOR, k.unlit(floorTex));
  // A raised stage under the table.
  const stageTex = k.tex(512, 512, (ctx, w, h) => { drawFelt(ctx, w, h, '#1a2234', 5, 0.06); lightPool(ctx, w / 2, h / 2, w * 0.55, '#fff2dc', 0.35); vignette(ctx, w, h, 0.6); });
  k.box(3.2, 0.12, 2.6, k.unlit(stageTex), [0, FLOOR - 0.06 + 0.001, 0]);

  const wallTex = (seed: number, title: boolean) => k.tex(1024, 512, (ctx, w, h) => {
    ctx.fillStyle = '#121824'; ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    for (let x = 0; x < w; x += w / 10) {
      ctx.fillStyle = mix('#0c111b', '#1a2333', r()); ctx.fillRect(x + 4, h * 0.08, w / 10 - 8, h * 0.84);
      ctx.fillStyle = 'rgba(200,170,110,.18)'; ctx.fillRect(x + w / 20 - 1, h * 0.1, 2, h * 0.8);
    }
    if (title) {
      ctx.fillStyle = 'rgba(232,212,160,.85)'; ctx.font = `600 ${Math.round(h * 0.07)}px "Reem Kufi", serif`;
      ctx.textAlign = 'center'; ctx.direction = 'rtl'; ctx.fillText('بطولة شطرنج العرب', w / 2, h * 0.16);
    }
    verticalShade(ctx, w, h, 0.7, 0.7);
    vignette(ctx, w, h, 0.55);
  });
  k.wall('n', R * 2, H, R, FLOOR, k.unlit(wallTex(1, true)));
  k.wall('s', R * 2, H, R, FLOOR, k.unlit(wallTex(2, false)));
  k.wall('e', R * 2, H, R, FLOOR, k.unlit(wallTex(3, false)));
  k.wall('w', R * 2, H, R, FLOOR, k.unlit(wallTex(4, false)));
  k.ceiling(R * 2, R * 2, FLOOR + H, k.unlit('#05070a'));

  // Live demonstration board for the audience on the far wall.
  const demo = k.tex(512, 512, () => undefined, false);
  const drawDemo = (pieces: Map<string, string>) => {
    const ctx = demo.getContext() as unknown as Ctx;
    const w = demo.getSize().width, s = w / 9, o = s / 2;
    ctx.fillStyle = '#0a0d14'; ctx.fillRect(0, 0, w, w);
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      ctx.fillStyle = (r + f) % 2 ? '#e6dcc4' : '#7a5c3c';
      ctx.fillRect(o + f * s, o + (7 - r) * s, s, s);
    }
    const glyph: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(s * 0.86)}px "DejaVu Sans", "Segoe UI Symbol", "Noto Sans Symbols2", serif`;
    for (const [sq, code] of pieces) {
      const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
      const x = o + (f + 0.5) * s, y = o + (7 - r + 0.5) * s + s * 0.04;
      ctx.fillStyle = code[0] === 'w' ? '#fbf7ee' : '#14110e';
      ctx.strokeStyle = code[0] === 'w' ? '#14110e' : '#fbf7ee'; ctx.lineWidth = s * 0.05;
      ctx.strokeText(glyph[code[1]!]!, x, y); ctx.fillText(glyph[code[1]!]!, x, y);
    }
    ctx.fillStyle = '#c9a24a'; ctx.font = `600 ${Math.round(s * 0.3)}px system-ui`;
    for (let i = 0; i < 8; i++) { ctx.fillText('abcdefgh'[i]!, o + (i + 0.5) * s, w - o / 2); ctx.fillText(String(8 - i), o / 2, o + (i + 0.5) * s); }
    demo.update(false);
  };
  drawDemo(new Map());
  const demoMat = k.unlit(demo);
  demo.level = 0.9;
  k.plane(1.9, 1.9, demoMat, [0, FLOOR + 2.35, R - 0.05]);
  k.box(2.05, 2.05, 0.04, k.unlit('#05070a'), [0, FLOOR + 2.35, R - 0.02]);

  // Audience rows in the dark.
  const seat = k.unlit('#0d1119');
  for (let row = 0; row < 3; row++) for (const side of [-1, 1]) {
    k.box(2.2, 0.45, 0.5, seat, [side * 2.4, FLOOR + 0.22, -0.6 + row * 0.9]);
    k.box(2.2, 0.5, 0.08, seat, [side * 2.4, FLOOR + 0.6, -0.6 + row * 0.9 + 0.22]);
  }
  // Table draped in navy cloth, with name placards and the light shaft above.
  const clothTex = k.tex(512, 512, (ctx, w, h) => drawFelt(ctx, w, h, '#1c2740', 8, 0.07));
  // Deep navy baize with a velvet sheen at grazing angles.
  const cloth = k.pbr('#5e6788', 0.92, 0, clothTex);
  cloth.sheen.isEnabled = true; cloth.sheen.intensity = 0.3; cloth.sheen.color = new Color3(0.4, 0.48, 0.75); cloth.sheen.roughness = 0.5;
  k.table(1.4, 1.0, cloth, cloth, FLOOR);
  k.box(1.405, 0.7, 1.005, cloth, [0, -0.38, 0]);
  const white = namePlate(k, 'الأبيض', [-0.42, 0, -0.42], 0);
  const black = namePlate(k, 'الأسود', [0.42, 0, 0.42], Math.PI);
  if (k.c.rich) {
    const shaft = k.tex(64, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      // Faint haze in the beam, fading out before it meets the cloth so no edge is ever visible.
      g.addColorStop(0, 'rgba(255,248,235,0)'); g.addColorStop(0.35, 'rgba(255,248,235,.045)'); g.addColorStop(0.7, 'rgba(255,248,235,.07)'); g.addColorStop(1, 'rgba(255,248,235,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }, false);
    const m = k.unlit(shaft, { additive: true });
    m.backFaceCulling = false;
    k.cyl(FLOOR + H - 0.2, 0.22, 1.1, m, [0, (FLOOR + H - 0.2) / 2 + 0.05, 0], 32);
  }
  return {
    info: venueById('hall'),
    lighting: {
      keyDir: new Vector3(0.12, -1, -0.18).normalize(), keyColor: K(4800), keyIntensity: 4.2,
      envIntensity: 0.9, envRotationY: 0, exposure: 1.08, contrast: 1.26, clear: new Color4(0.01, 0.012, 0.02, 1),
      pool: 0.52, rim: { color: K(5200), intensity: 1.3 }, vignette: 2.6,
      studio: {
        wall: tint(5500, 0.07), floor: tint(4500, 0.04), ceiling: tint(5500, 0.03),
        panels: [
          { az: 0, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 3.14, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 0, el: 1.35, w: 0.3, h: 0.22, color: tint(4200, 1), power: 16 },
          { az: -1.6, el: 0.3, w: 0.08, h: 0.5, color: tint(4800, 1), power: 1.8 },
          { az: 1.6, el: 0.3, w: 0.08, h: 0.5, color: tint(4800, 1), power: 1.4 },
          { az: 3.1, el: 0.15, w: 0.6, h: 0.1, color: tint(3400, 1), power: 0.35 },
        ],
      },
    },
    clockSpot: new Vector3(0.5, 0, 0.02),
    onPosition: drawDemo,
    setNames(w, b) { white.set(w); black.set(b); },
    dispose: () => k.dispose(),
  };
}

function buildClub(k: Kit): BuiltVenue {
  const R = 3.4, H = 3.2;
  const floorTex = k.tex(1024, 1024, (ctx, w, h) => {
    for (let i = 0; i < 12; i++) drawWood(ctx, 0, (i * h) / 12, w, h / 12 - 2, WOODS.mahogany, 70 + i, 1.2);
    ctx.fillStyle = 'rgba(15,8,4,.55)'; ctx.fillRect(0, 0, w, h);
    lightPool(ctx, w * 0.5, h * 0.5, w * 0.35, '#ffcf80', 0.25);
    vignette(ctx, w, h, 0.9);
  });
  k.floor(R * 2, R * 2, FLOOR, k.unlit(floorTex));
  const rugTex = k.tex(512, 768, (ctx, w, h) => { drawRug(ctx, w, h, 52, '#1d3a2a', '#3a1a12', '#b88a3c'); vignette(ctx, w, h, 0.55); });
  k.floor(2.1, 2.9, FLOOR + 0.004, k.unlit(rugTex));
  const shelfTex = (seed: number) => k.tex(1024, 768, (ctx, w, h) => {
    drawBookshelf(ctx, w, h, seed, WOODS.mahogany, 7); verticalShade(ctx, w, h, 0.6, 0.45);
    lightPool(ctx, w * 0.5, h * 0.7, w * 0.5, '#ffc070', 0.14); vignette(ctx, w, h, 0.5);
  });
  for (const [side, seed] of [['n', 11], ['e', 12], ['s', 13]] as const) k.wall(side, R * 2, H, R, FLOOR, k.unlit(shelfTex(seed), { uv: [2, 1] }));
  // West wall: panelled, with a tall rainy window.
  const westTex = k.tex(1024, 512, (ctx, w, h) => { drawWood(ctx, 0, 0, w, h, WOODS.mahogany, 9, 1.4); verticalShade(ctx, w, h, 0.6, 0.5); vignette(ctx, w, h, 0.5); });
  k.wall('w', R * 2, H, R, FLOOR, k.unlit(westTex));
  const winTex = k.tex(512, 768, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0f1a2e'); g.addColorStop(0.6, '#2a3a5a'); g.addColorStop(0.85, '#c07a4a'); g.addColorStop(1, '#1a1208');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const r = rng(4);
    ctx.strokeStyle = 'rgba(200,220,255,.18)'; ctx.lineWidth = 1.2;
    for (let i = 0; i < 260; i++) { const x = r() * w, y = r() * h, l = 6 + r() * 22; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2, y + l); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,190,110,.8)';
    for (let i = 0; i < 26; i++) ctx.fillRect(r() * w, h * (0.72 + r() * 0.12), 2 + r() * 3, 2 + r() * 3);
    ctx.fillStyle = '#20120a'; ctx.fillRect(w / 2 - 7, 0, 14, h); for (const f of [0.33, 0.66]) ctx.fillRect(0, h * f - 6, w, 12);
    ctx.lineWidth = 26; ctx.strokeStyle = '#20120a'; ctx.strokeRect(0, 0, w, h);
  }, false);
  k.plane(1.3, 2.0, k.unlit(winTex), [-R + 0.02, FLOOR + 1.55, -0.3], -Math.PI / 2);
  k.ceiling(R * 2, R * 2, FLOOR + H, k.unlit('#0c0705'));
  const leather = k.unlit('#2a120a');
  armchair(k, leather, [-1.9, 0, 1.4], 2.4);
  armchair(k, leather, [1.9, 0, -1.6], -0.6);
  const topTex = k.tex(1024, 768, (ctx, w, h) => {
    drawWood(ctx, 0, 0, w, h, WOODS.oak, 61, 2);
    // Green leather inset, as on old club tables.
    ctx.fillStyle = '#21402c'; ctx.fillRect(w * 0.08, h * 0.1, w * 0.84, h * 0.8);
    drawFelt(ctx, 0, 0, '#00000000', 1, 0);
    ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 3; ctx.strokeRect(w * 0.09, h * 0.115, w * 0.82, h * 0.77);
  });
  k.table(1.3, 0.95, k.pbr('#ffffff', 0.45, 0, topTex), k.pbr('#3a2412', 0.5), FLOOR);
  // Banker's lamp: brass stem, green glass shade.
  const brass = k.pbr('#c89b4a', 0.3, 1);
  const lp: [number, number, number] = [-0.5, 0, 0.33];
  k.lathe([[0.08, 0], [0.075, 0.02], [0.02, 0.03], [0.012, 0.3], [0, 0.3]], brass, lp);
  const shade = k.cyl(0.24, 0.07, 0.07, k.glow('#2f7a4a', 0.9), [lp[0], 0.31, lp[2]], 3);
  shade.unfreezeWorldMatrix(); shade.rotation.z = Math.PI / 2; shade.rotation.y = 0.3; shade.computeWorldMatrix(true); shade.freezeWorldMatrix();
  k.box(0.2, 0.01, 0.05, k.glow('#fff0c0', 1.4), [lp[0], 0.285, lp[2]]);
  teaGlass(k, [-0.46, 0, -0.34]);

  return {
    info: venueById('club'),
    lighting: {
      keyDir: new Vector3(0.55, -0.72, -0.4).normalize(), keyColor: K(3900), keyIntensity: 3.0,
      envIntensity: 1.0, envRotationY: 3.6, exposure: 1.1, contrast: 1.22, clear: new Color4(0.04, 0.03, 0.02, 1),
      pool: 0.6, rim: { color: K(3400), intensity: 1.1 }, vignette: 2.4,
      practicals: [{ p: new Vector3(-0.5, 0.27, 0.33), color: K(2700), intensity: 0.5, range: 1.0 }],
      studio: {
        wall: tint(3300, 0.12), floor: tint(3000, 0.065), ceiling: tint(3200, 0.045),
        panels: [
          { az: 0, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 3.14, el: 0.15, w: 1.2, h: 0.5, color: [1, 0.93, 0.85], power: 0.22, soft: 0.8 },
          { az: 0.2, el: 1.22, w: 0.48, h: 0.3, color: tint(2900, 1), power: 8 },
          { az: -2.2, el: 0.25, w: 0.18, h: 0.06, color: [0.05, 0.35, 0.12], power: 3 },
          { az: -1.6, el: 0.35, w: 0.1, h: 0.5, color: tint(3100, 1), power: 2.4 },
          { az: 1.6, el: 0.35, w: 0.1, h: 0.5, color: tint(3000, 1), power: 1.6 },
          { az: 1.0, el: 0.3, w: 0.3, h: 0.35, color: tint(8000, 1), power: 0.3 },
        ],
      },
    },
    clockSpot: new Vector3(0.48, 0, 0.02),
    dispose: () => k.dispose(),
  };
}

export function buildVenue(id: VenueId, c: VenueContext): BuiltVenue {
  const k = new Kit(c, id);
  switch (id) {
    case 'majlis': return buildMajlis(k);
    case 'hall': return buildHall(k);
    case 'club': return buildClub(k);
    default: return buildStudy(k);
  }
}

/** Local venue coordinates (x right, z toward black) to world space. */
export function venueToWorld(c: { center: Vector3; fwd: Vector3; tableY: number }, local: Vector3): Vector3 {
  const right = Vector3.Cross(Vector3.Up(), c.fwd).normalize();
  return new Vector3(c.center.x, c.tableY, c.center.z).add(right.scale(local.x)).add(c.fwd.scale(local.z)).add(new Vector3(0, local.y, 0));
}

export { withAlpha };
