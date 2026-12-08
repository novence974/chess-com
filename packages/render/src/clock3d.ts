/**
 * A tournament chess clock on the table: wooden case, LCD with both times, two rocker
 * buttons. Pure display: the game controller owns the time; this only shows it and
 * animates the press. The LCD redraws only when the shown text changes.
 */
import type { Scene } from '@babylonjs/core/scene.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import type { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { canvasTexture, drawWood, WOODS, type Ctx } from './textures.js';

export interface ClockFace {
  /** Remaining ms, or null for untimed games. */
  w: number | null;
  b: number | null;
  running: 'w' | 'b' | null;
  flagged?: 'w' | 'b' | null;
}

export function formatClock(ms: number | null): string {
  if (ms == null) return '–:––';
  const t = Math.max(0, ms);
  if (t < 20000) return (Math.floor(t / 100) / 10).toFixed(1);
  const s = Math.ceil(t / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}

export class Clock3D {
  readonly root: TransformNode;
  private lcd: DynamicTexture;
  private meshes: Mesh[] = [];
  private btn: Record<'w' | 'b', Mesh>;
  private btnTarget: Record<'w' | 'b', number> = { w: 0, b: 0 };
  private shown = '';
  private disposables: { dispose(): void }[] = [];
  /** Called when the face texture changed and the scene needs a frame. */
  onChange?: () => void;

  /**
   * @param pos world position of the clock's footprint centre on the table
   * @param fwd direction from white's side to black's side
   * @param faceDir horizontal direction the LCD faces
   */
  private whiteOnRight = true;
  private last: ClockFace = { w: null, b: null, running: null };
  private fwd: Vector3;

  constructor(private scene: Scene, pos: Vector3, fwd: Vector3, faceDir: Vector3, shadows?: ShadowGenerator) {
    const root = (this.root = new TransformNode('clock', scene));
    root.position = pos.clone();
    this.fwd = fwd.clone();
    // Local frame: the face is on local -x; the buttons sit at the two ends of local z.
    const faceSign = -1;

    const woodTex = this.track(canvasTexture(scene, 256, 128, (ctx, w, h) => drawWood(ctx, 0, 0, w, h, WOODS.walnut, 404, 0.8)));
    const wood = this.track(new PBRMaterial('clockWood', scene));
    wood.albedoTexture = woodTex; wood.roughness = 0.35; wood.metallic = 0;
    const dark = this.track(new PBRMaterial('clockDark', scene));
    dark.albedoColor = new Color3(0.02, 0.02, 0.02); dark.roughness = 0.4; dark.metallic = 0;
    const brass = this.track(new PBRMaterial('clockBrass', scene));
    brass.albedoColor = Color3.FromHexString('#c9a24a').toLinearSpace(); brass.roughness = 0.3; brass.metallic = 1;

    const L = 0.2, Hh = 0.075, D = 0.085;
    const body = this.add(CreateBox('clockBody', { width: D, height: Hh, depth: L }, scene), wood);
    body.position.y = Hh / 2;
    // Slanted face panel.
    const face = this.add(CreateBox('clockFace', { width: 0.012, height: Hh * 0.92, depth: L * 0.92 }, scene), dark);
    face.position.set(faceSign * (D / 2 + 0.002), Hh * 0.5, 0);
    face.rotation.z = faceSign * 0.28;
    this.lcd = this.track(canvasTexture(scene, 512, 160, () => undefined, { mips: true, wrap: false, name: 'clockLcd' }));
    const lcdMat = this.track(new StandardMaterial('clockLcdMat', scene));
    lcdMat.disableLighting = true; lcdMat.emissiveTexture = this.lcd; lcdMat.emissiveColor = Color3.Black(); this.lcd.level = 0.9;
    lcdMat.diffuseColor = Color3.Black(); lcdMat.specularColor = Color3.Black();
    const lcdPlane = this.add(CreatePlane('clockLcd', { width: L * 0.82, height: Hh * 0.6 }, scene), lcdMat);
    lcdPlane.position.set(faceSign * (D / 2 + 0.0095), Hh * 0.52, 0);
    lcdPlane.rotation.y = -faceSign * Math.PI / 2;
    // Tilt the screen back with the face panel (about its own horizontal axis).
    lcdPlane.rotate(new Vector3(1, 0, 0), -0.28);
    // Buttons: white's at the white end.
    const mkBtn = (side: 'w' | 'b') => {
      const b = this.add(CreateBox(`clockBtn_${side}`, { width: D * 0.62, height: 0.022, depth: L * 0.32 }, scene), side === 'w' ? brass : dark);
      b.position.set(0, Hh + 0.011, (side === 'w' ? -1 : 1) * L * 0.25);
      b.metadata = { clockButton: side };
      b.metadata = { clockButton: side };
      return b;
    };
    this.btn = { w: mkBtn('w'), b: mkBtn('b') };
    // A small brass lever in the middle (the pause switch of real clocks).
    const lever = this.add(CreateCylinder('clockLever', { height: 0.012, diameter: 0.012, tessellation: 12 }, scene), brass);
    lever.position.set(0, Hh + 0.006, 0);
    for (const m of this.meshes) {
      m.metadata = { ...(m.metadata ?? {}), clock: true };
      shadows?.addShadowCaster(m, false);
      m.receiveShadows = true;
    }
    this.btnTarget = { w: 0, b: 0 };
    this.orient(faceDir);
  }

  /**
   * Turn the clock so its display faces `faceDir` (toward the player at the near side),
   * with White's button at the end nearer White.
   */
  orient(faceDir: Vector3): void {
    const f = new Vector3(faceDir.x, 0, faceDir.z).normalize();
    // local -x must point along f: (-cos y, 0, sin y) = f.
    let yaw = Math.atan2(f.z, -f.x);
    const zAxis = () => new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    // White's button (local -z end) goes toward White's side.
    if (Vector3.Dot(zAxis().scale(-1), this.fwd.scale(-1)) < 0) {
      // Flip by mirroring along z: rotate 180° about the face normal is impossible, so swap ends instead.
      this.swap = true;
    } else this.swap = false;
    this.root.rotation.y = yaw;
    const viewerRight = Vector3.Cross(Vector3.Up(), f.scale(-1));
    const whiteEnd = zAxis().scale(this.swap ? 1 : -1);
    this.whiteOnRight = Vector3.Dot(whiteEnd, viewerRight) > 0;
    const L = 0.2;
    this.btn.w.position.z = (this.swap ? 1 : -1) * L * 0.25;
    this.btn.b.position.z = (this.swap ? -1 : 1) * L * 0.25;
    void yaw;
    this.setFace(this.last, true);
  }
  private swap = false;

  private track<T extends { dispose(): void }>(d: T): T { this.disposables.push(d); return d; }
  private add<T extends Mesh>(m: T, mat: PBRMaterial | StandardMaterial): T {
    m.parent = this.root; m.material = mat; m.isPickable = true; this.meshes.push(m); this.track(m); return m;
  }

  isClockMesh(m: AbstractMesh | null | undefined): boolean { return !!m && this.meshes.includes(m as Mesh); }

  /** Press: the player's button goes down, the other one rises. */
  press(side: 'w' | 'b'): void {
    this.btnTarget[side] = -0.009;
    this.btnTarget[side === 'w' ? 'b' : 'w'] = 0;
  }

  /** Both buttons level (new game). */
  level(): void { this.btnTarget = { w: 0, b: 0 }; }

  /** Returns true while a button is moving (the scene should keep rendering). */
  tick(dt: number): boolean {
    let moving = false;
    for (const side of ['w', 'b'] as const) {
      const b = this.btn[side];
      const base = 0.075 + 0.011;
      const target = base + this.btnTarget[side];
      const d = target - b.position.y;
      if (Math.abs(d) > 1e-5) { b.position.y += d * Math.min(1, dt * 30); moving = true; } else b.position.y = target;
    }
    return moving;
  }

  setFace(f: ClockFace, force = false): void {
    const key = `${formatClock(f.w)}|${formatClock(f.b)}|${f.running}|${f.flagged}`;
    this.last = f;
    if (!force && key === this.shown) return;
    this.shown = key;
    const ctx = this.lcd.getContext() as unknown as Ctx;
    const { width: w, height: h } = this.lcd.getSize();
    ctx.fillStyle = '#8d9a86'; ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(w / 2 - 1, 8, 2, h - 16);
    ctx.font = `700 ${Math.round(h * 0.5)}px ui-monospace, "DejaVu Sans Mono", Menlo, monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const sides: ['w' | 'b', number][] = this.whiteOnRight ? [['b', w * 0.25], ['w', w * 0.75]] : [['w', w * 0.25], ['b', w * 0.75]];
    for (const [side, x] of sides) {
      const ms = f[side];
      ctx.fillStyle = 'rgba(0,0,0,.07)'; ctx.fillText('88:88', x, h * 0.55);
      ctx.fillStyle = f.flagged === side ? '#5a0d08' : '#141a12';
      ctx.fillText(formatClock(ms), x, h * 0.55);
      if (f.running === side) { ctx.beginPath(); ctx.moveTo(x - 8, 14); ctx.lineTo(x + 8, 14); ctx.lineTo(x, 26); ctx.closePath(); ctx.fill(); }
      if (f.flagged === side) { ctx.fillRect(x + w * 0.17, 12, 4, 26); ctx.fillRect(x + w * 0.17, 12, 18, 11); }
    }
    this.lcd.update(true);
    this.onChange?.();
  }

  dispose(): void { for (const d of this.disposables.reverse()) d.dispose(); this.root.dispose(); }
}
