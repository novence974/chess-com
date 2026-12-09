/**
 * Cinematic helpers: a procedural studio environment per venue (image-based light and
 * reflections painted to match the room: a warm overhead softbox, strip lights that draw
 * long specular ribbons down the pieces, a dim window, dark walls), and soft contact
 * shadows that ground every piece on the board.
 *
 * The environment is written as a small Radiance .hdr (RGBE) panorama in memory and fed to
 * the same HDRCubeTexture path as a downloaded HDRI, so it gets the engine's own GPU
 * prefiltering and spherical harmonics. No download, a few milliseconds of CPU.
 */
import type { Scene } from '@babylonjs/core/scene.js';
import { Vector3, Matrix, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js';

export type RGB = [number, number, number];

/** A rectangular light panel in the panorama, placed by azimuth/elevation (radians). */
export interface Panel { az: number; el: number; w: number; h: number; color: RGB; power: number; soft?: number }

export interface StudioSpec {
  /** Radiance of the walls at eye level, of the floor and of the ceiling (linear). */
  wall: RGB; floor: RGB; ceiling: RGB;
  panels: Panel[];
}

/** Colour of a tungsten or daylight source, roughly, for a temperature in kelvin (linear RGB, max 1). */
export function kelvin(k: number): RGB {
  const t = k / 100;
  let r: number, g: number, b: number;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const lin = (v: number) => Math.pow(Math.min(255, Math.max(0, v)) / 255, 2.2);
  return [lin(r), lin(g), lin(b)];
}

const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

function radiance(s: StudioSpec, az: number, el: number): RGB {
  // Room: floor below, ceiling above, walls between, with a soft gradient.
  const up = Math.sin(el);
  const c: RGB = up >= 0
    ? [s.wall[0] + (s.ceiling[0] - s.wall[0]) * smooth(0.25, 0.9, up), s.wall[1] + (s.ceiling[1] - s.wall[1]) * smooth(0.25, 0.9, up), s.wall[2] + (s.ceiling[2] - s.wall[2]) * smooth(0.25, 0.9, up)]
    : [s.wall[0] + (s.floor[0] - s.wall[0]) * smooth(0, 0.5, -up), s.wall[1] + (s.floor[1] - s.wall[1]) * smooth(0, 0.5, -up), s.wall[2] + (s.floor[2] - s.wall[2]) * smooth(0, 0.5, -up)];
  for (const p of s.panels) {
    let da = Math.abs(az - p.az) % (Math.PI * 2); if (da > Math.PI) da = Math.PI * 2 - da;
    // Panels near the zenith: measure azimuth distance on the sphere, not in raw angle.
    const dx = da * Math.cos(el), dy = Math.abs(el - p.el);
    const soft = p.soft ?? 0.35;
    const f = (1 - smooth(p.w * (1 - soft), p.w, dx)) * (1 - smooth(p.h * (1 - soft), p.h, dy));
    if (f > 0) { c[0] += p.color[0] * p.power * f; c[1] += p.color[1] * p.power * f; c[2] += p.color[2] * p.power * f; }
  }
  return c;
}

/** Encode a float RGB pixel as RGBE. */
function rgbe(r: number, g: number, b: number, out: Uint8Array, o: number): void {
  const v = Math.max(r, g, b);
  if (v < 1e-32) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; return; }
  const e = Math.ceil(Math.log2(v) + 1e-9);
  const sc = 256 / Math.pow(2, e);
  out[o] = Math.min(255, Math.floor(r * sc)); out[o + 1] = Math.min(255, Math.floor(g * sc)); out[o + 2] = Math.min(255, Math.floor(b * sc)); out[o + 3] = e + 128;
}

/** Paint the studio as an equirectangular .hdr and return an object URL for HDRCubeTexture. */
export function studioHdrUrl(s: StudioSpec, width = 512): string {
  const W = width, H = width / 2;
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`;
  const head = new TextEncoder().encode(header);
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const el = Math.PI / 2 - ((y + 0.5) / H) * Math.PI; // top row looks straight up
    for (let x = 0; x < W; x++) {
      const az = ((x + 0.5) / W) * Math.PI * 2 - Math.PI;
      const c = radiance(s, az, el);
      rgbe(c[0], c[1], c[2], px, (y * W + x) * 4);
    }
    // A scanline starting with bytes 2,2 would be read as run-length encoded: nudge it.
    const o = y * W * 4;
    if (px[o] === 2 && px[o + 1] === 2) px[o] = 3;
  }
  const all = new Uint8Array(head.length + px.length);
  all.set(head, 0); all.set(px, head.length);
  return URL.createObjectURL(new Blob([all], { type: 'application/octet-stream' }));
}

// ------------------------------------------------------------------ contact shadows

/**
 * Soft dark grounding under every piece: one small textured quad drawn as thin instances
 * (a single draw call for all 32). As a piece lifts, its shadow spreads and fades; when it
 * lands it tightens again.
 */
export class ContactShadows {
  readonly mesh: Mesh;
  private mat: StandardMaterial;
  private n = 0;
  private matrices = new Float32Array(0);
  private colors = new Float32Array(0);

  constructor(scene: Scene, private strength = 0.55) {
    const tex = new DynamicTexture('contactShadow', { width: 128, height: 128 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    // Dense core under the base, long feathered falloff: ambient occlusion more than a cast shadow.
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.38, 'rgba(0,0,0,0.85)'); g.addColorStop(0.55, 'rgba(0,0,0,0.42)');
    g.addColorStop(0.75, 'rgba(0,0,0,0.12)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    tex.update(false); tex.hasAlpha = true;
    const m = new StandardMaterial('contactShadowMat', scene);
    m.diffuseColor = Color3.Black(); m.specularColor = Color3.Black(); m.emissiveColor = Color3.Black();
    m.disableLighting = true; m.opacityTexture = tex; m.disableDepthWrite = true; m.backFaceCulling = false;
    m.zOffset = -1; m.fogEnabled = false;
    this.mat = m;
    const mesh = CreateGround('contactShadows', { width: 1, height: 1 }, scene);
    mesh.material = m; mesh.isPickable = false; mesh.alwaysSelectAsActiveMesh = true;
    mesh.hasVertexAlpha = true;
    this.mesh = mesh;
  }

  /** One entry per piece: base centre, base radius, height above the surface below it, piece height. */
  update(list: { x: number; z: number; y: number; r: number; lift: number; h: number }[]): void {
    if (list.length !== this.n) {
      this.n = list.length;
      this.matrices = new Float32Array(this.n * 16);
      this.colors = new Float32Array(this.n * 4);
    }
    const M = new Matrix();
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      const k = Math.min(1, Math.max(0, e.lift / (e.h * 0.9)));
      const size = e.r * (2.5 + k * 2.2);
      Matrix.ComposeToRef(new Vector3(size, 1, size), IDENT_Q, new Vector3(e.x, e.y, e.z), M);
      M.copyToArray(this.matrices, i * 16);
      this.colors.set([0, 0, 0, this.strength * (1 - k) * (1 - k * 0.3)], i * 4);
    }
    this.mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
    this.mesh.thinInstanceSetBuffer('color', this.colors, 4, false);
  }

  setEnabled(on: boolean): void { this.mesh.setEnabled(on); }
  dispose(): void { this.mesh.dispose(); this.mat.dispose(); }
}

const IDENT_Q = Quaternion.Identity();
