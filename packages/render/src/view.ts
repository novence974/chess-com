/**
 * ChessView: the 3D board. It renders state and gestures; it never decides
 * whether a move is legal. The app asks chess-core and tells the view what to show.
 */
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine.js';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3, Quaternion, Matrix } from '@babylonjs/core/Maths/math.vector.js';
import { Plane } from '@babylonjs/core/Maths/math.plane.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { PointerEventTypes, type PointerInfo } from '@babylonjs/core/Events/pointerEvents.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import '@babylonjs/core/Helpers/sceneHelpers.js';
import '@babylonjs/core/Rendering/depthRendererSceneComponent.js';
import '@babylonjs/core/Culling/ray.js';
import { loadPack, type PieceCode, type PackManifest } from './pack.js';
import { walnutTexture } from './table.js';
import { PerfMonitor } from './perf.js';

export type Sq = string; // "e4"
export type Quality = 'low' | 'medium' | 'high';
export type CameraView = 'three-quarter' | 'top' | 'eye';

export interface ViewOptions {
  canvas: HTMLCanvasElement;
  packUrl: string;
  hdrUrl: string;
  /** Force a backend; default picks WebGPU when available. */
  backend?: 'auto' | 'webgpu' | 'webgl2';
  quality?: Quality;
  onProgress?: (label: string, loaded: number, total: number) => void;
}

export interface GestureHandlers {
  /** May the player pick up the piece on this square? */
  canPick(sq: Sq): boolean;
  /** Legal destinations for highlighting and drop validation. */
  targets(sq: Sq): Sq[];
  /** Player released on a legal square. The view has already placed the piece there. */
  onMove(from: Sq, to: Sq): void;
  onPickUp?(sq: Sq): void;
  onDrop?(speed: number): void;
}

interface PieceNode { node: TransformNode; code: PieceCode; home: Sq; meshes: AbstractMesh[]; promoted?: boolean }

interface Tween {
  node: TransformNode; from: Vector3; to: Vector3; t: number; dur: number; arc: number;
  ease: (t: number) => number; done: () => void;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const isMobile = () => matchMedia('(pointer: coarse)').matches;

export class ChessView {
  engine!: AbstractEngine;
  scene!: Scene;
  camera!: ArcRotateCamera;
  perf!: PerfMonitor;
  backend: 'WebGPU' | 'WebGL2' | 'WebGL1' = 'WebGL2';
  manifest!: PackManifest;
  quality: Quality = 'high';
  showHints = true;
  /** True when the last player move came from a drag (piece already on its square). */
  lastGestureWasDrag = false;

  private sun!: DirectionalLight;
  private shadows!: ShadowGenerator;
  private pipeline?: DefaultRenderingPipeline;
  private pieces = new Map<Sq, PieceNode>();
  private all: PieceNode[] = [];
  private meshToPiece = new Map<AbstractMesh, PieceNode>();
  private templates = new Map<PieceCode, TransformNode>();
  private tweens: Tween[] = [];
  private captured: Record<'w' | 'b', number> = { w: 0, b: 0 };

  // Board frame, computed from the model.
  private center = Vector3.Zero();
  private fwd = new Vector3(0, 0, 1);
  private right = new Vector3(1, 0, 0);
  private S = 0.06;
  private topY = 0;
  private orientation: 'w' | 'b' = 'w';

  // Gesture state.
  private handlers?: GestureHandlers;
  private drag?: {
    p: PieceNode; from: Sq; targets: Sq[]; startX: number; startY: number; moved: boolean;
    target: Vector3; vel: Vector3; prev: Vector3; tilt: Quaternion; pointerId: number;
  };
  private selected?: { p: PieceNode; from: Sq; targets: Sq[] };
  private hintMeshes: AbstractMesh[] = [];
  private hoverRing!: Mesh;
  private selectRing!: Mesh;
  private checkRing!: Mesh;
  private lastMoveMarks: Mesh[] = [];

  async init(o: ViewOptions): Promise<void> {
    this.engine = await this.createEngine(o.canvas, o.backend ?? 'auto');
    const scene = (this.scene = new Scene(this.engine));
    scene.clearColor = new Color4(0.035, 0.028, 0.024, 1);
    scene.skipPointerMovePicking = true;
    this.perf = new PerfMonitor(this.engine, scene);

    // Image-based lighting from the HDRI, prefiltered once on the GPU.
    o.onProgress?.('hdri', 0, 1);
    const env = new HDRCubeTexture(o.hdrUrl, scene, 256, false, true, false, true);
    scene.environmentTexture = env;
    scene.environmentIntensity = 0.85;
    const sky = scene.createDefaultSkybox(env, true, 40, 0.75, false);
    if (sky?.material) (sky.material as PBRMaterial).microSurface = 0.25;
    if (sky) { sky.isPickable = false; sky.visibility = 0.4; }

    const ip = scene.imageProcessingConfiguration;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.15;
    ip.contrast = 1.12;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 2.2;
    ip.vignetteColor = new Color4(0, 0, 0, 0);

    // Key light: a warm low "lamp" matching the sunset HDRI. Casts the shadows.
    this.sun = new DirectionalLight('key', new Vector3(-0.45, -1, 0.55).normalize(), scene);
    this.sun.intensity = 2.6;
    this.sun.diffuse = new Color3(1, 0.88, 0.74);
    this.sun.autoCalcShadowZBounds = true;

    o.onProgress?.('pack', 0, 1);
    const { manifest, container } = await loadPack(scene, o.packUrl, (l, t) => o.onProgress?.('pack', l, t));
    this.manifest = manifest;
    container.addAllToScene();
    this.buildPieces(manifest, container.rootNodes as TransformNode[]);
    this.buildTable();
    this.buildMarkers();
    this.buildCamera(o.canvas);
    this.setQuality(o.quality ?? (isMobile() ? 'medium' : 'high'));

    scene.onBeforeRenderObservable.add(() => this.tick(this.engine.getDeltaTime() / 1000));
    scene.onPointerObservable.add((pi) => this.onPointer(pi));
    this.engine.runRenderLoop(() => scene.render());
    addEventListener('resize', () => { this.engine.resize(); this.fitCamera(); });
    document.addEventListener('visibilitychange', () => this.perf.reset());
    await scene.whenReadyAsync();
  }

  private async createEngine(canvas: HTMLCanvasElement, want: 'auto' | 'webgpu' | 'webgl2'): Promise<AbstractEngine> {
    if (want !== 'webgl2' && (await WebGPUEngine.IsSupportedAsync)) {
      try {
        const e = new WebGPUEngine(canvas, { antialias: true, adaptToDeviceRatio: false, stencil: true });
        await e.initAsync();
        this.backend = 'WebGPU';
        return e;
      } catch (err) {
        console.warn('[arab-chess] WebGPU init failed, falling back to WebGL2', err);
      }
    }
    const e = new Engine(canvas, true, { stencil: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' }, false);
    this.backend = e.webGLVersion >= 2 ? 'WebGL2' : 'WebGL1';
    return e;
  }

  // ---------------------------------------------------------------- pieces

  private buildPieces(m: PackManifest, roots: TransformNode[]): void {
    const re = new RegExp(m.piecePattern);
    const groups = new Map<string, { code: PieceCode; parts: AbstractMesh[] }>();
    const nodes = roots.flatMap((r) => [r, ...r.getDescendants(false)]) as TransformNode[];
    let board: AbstractMesh | undefined;
    for (const n of nodes) {
      if (m.boardNode && n.name === m.boardNode && n instanceof AbstractMesh) board = n;
      const g = re.exec(n.name);
      if (!g) continue;
      const type = m.typeMap[g[1] ?? ''];
      if (!type) continue;
      const color = g[2] === 'W' ? 'w' : 'b';
      const key = `${type}${color}${g[3] ?? ''}`;
      const meshes = n instanceof AbstractMesh ? [n, ...n.getChildMeshes(false)] : n.getChildMeshes(false);
      const entry = groups.get(key) ?? { code: `${color}${type}` as PieceCode, parts: [] };
      entry.parts.push(...meshes);
      groups.set(key, entry);
    }
    if (board) { board.receiveShadows = true; board.isPickable = true; board.metadata = { board: true }; }

    // Measure each group in world space.
    const info = [...groups.values()].map((gr) => {
      let min = new Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
      for (const p of gr.parts) {
        p.computeWorldMatrix(true);
        const bb = p.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, bb.minimumWorld); max = Vector3.Maximize(max, bb.maximumWorld);
      }
      return { ...gr, c: min.add(max).scale(0.5), minY: min.y, height: max.y - min.y };
    });
    this.topY = Math.min(...info.map((i) => i.minY));
    if (m.board) {
      // Explicit board frame from the pack (the model's own piece layout may be mid-game).
      this.S = m.board.squareSize;
      this.center = new Vector3(m.board.center[0], this.topY, m.board.center[1]);
      this.fwd = new Vector3(m.board.forward[0], 0, m.board.forward[1]).normalize();
    } else {
      // Fallback: infer from pawns standing on ranks 2 and 7.
      const wp = info.filter((i) => i.code === 'wp'), bp = info.filter((i) => i.code === 'bp');
      if (wp.length !== 8 || bp.length !== 8) throw new Error(`pack: expected 8+8 pawns, got ${wp.length}+${bp.length}`);
      const avg = (a: typeof info) => a.reduce((s, i) => s.addInPlace(i.c), Vector3.Zero()).scale(1 / a.length);
      const aw = avg(wp), ab = avg(bp);
      const d = ab.subtract(aw); d.y = 0;
      this.S = d.length() / 5;
      this.fwd = d.normalize();
      this.center = aw.add(ab).scale(0.5); this.center.y = this.topY;
    }
    this.right = Vector3.Cross(Vector3.Up(), this.fwd).normalize();
    if (m.board?.mirrorFiles) this.right.scaleInPlace(-1);

    // Every piece goes to its standard home square, whatever the model layout was.
    const HOME: Record<string, string[]> = {
      wp: ['a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'g2', 'h2'], bp: ['a7', 'b7', 'c7', 'd7', 'e7', 'f7', 'g7', 'h7'],
      wr: ['a1', 'h1'], br: ['a8', 'h8'], wn: ['b1', 'g1'], bn: ['b8', 'g8'],
      wb: ['c1', 'f1'], bb: ['c8', 'f8'], wq: ['d1'], bq: ['d8'], wk: ['e1'], bk: ['e8'],
    };
    const yaw = (c: 'w' | 'b') => ((c === 'w' ? m.board?.whiteYawDeg : m.board?.blackYawDeg) ?? 0) * Math.PI / 180;
    for (const i of info) {
      const sq = HOME[i.code]?.shift();
      if (!sq) continue;
      const node = new TransformNode(`piece_${i.code}_${sq}`, this.scene);
      // Pivot at the piece's footprint centre so it stands exactly on the square.
      node.position = new Vector3(i.c.x, this.topY, i.c.z);
      node.rotationQuaternion = Quaternion.Identity();
      for (const part of i.parts) {
        if (part.parent && i.parts.includes(part.parent as AbstractMesh)) continue;
        part.setParent(node);
      }
      const extra = yaw(i.code[0] as 'w' | 'b');
      if (extra) {
        // Bake the facing into the child transforms so the node itself stays upright-identity.
        const q = Quaternion.RotationAxis(Vector3.Up(), extra);
        for (const part of node.getChildren()) {
          const tn = part as TransformNode;
          tn.rotationQuaternion = q.multiply(tn.rotationQuaternion ?? Quaternion.FromEulerVector(tn.rotation));
          tn.position = tn.position.rotateByQuaternionToRef(q, new Vector3());
        }
      }
      node.position = this.squarePos(sq);
      const pn: PieceNode = { node, code: i.code, home: sq, meshes: i.parts };
      for (const mesh of i.parts) {
        mesh.isPickable = true;
        this.meshToPiece.set(mesh, pn);
      }
      node.metadata = { pieceHeight: i.height };
      this.pieces.set(sq, pn);
      this.all.push(pn);
      if (!this.templates.has(i.code)) this.templates.set(i.code, node);
    }
    if (this.all.length !== 32) console.warn(`[arab-chess] pack has ${this.all.length} pieces, expected 32`);
  }

  /** World position of a square centre on the board surface. */
  squarePos(sq: Sq): Vector3 {
    const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    return this.center.add(this.right.scale((f - 3.5) * this.S)).add(this.fwd.scale((r - 3.5) * this.S));
  }

  squareAt(p: Vector3): Sq | null {
    const d = p.subtract(this.center);
    const f = Math.floor(Vector3.Dot(d, this.right) / this.S + 4);
    const r = Math.floor(Vector3.Dot(d, this.fwd) / this.S + 4);
    if (f < 0 || f > 7 || r < 0 || r > 7) return null;
    return `${String.fromCharCode(97 + f)}${r + 1}`;
  }

  // ---------------------------------------------------------------- scenery

  private buildTable(): void {
    const t = CreateGround('table', { width: this.S * 40, height: this.S * 28 }, this.scene);
    t.position = this.center.clone();
    // The board model has its own thickness: put the table at its underside.
    const board = this.scene.meshes.find((m) => m.metadata?.board);
    t.position.y = board ? board.getBoundingInfo().boundingBox.minimumWorld.y - 0.0005 : this.topY - this.S * 0.4;
    const mat = new PBRMaterial('walnut', this.scene);
    const tex = walnutTexture(this.scene);
    tex.uScale = 3; tex.vScale = 2;
    mat.albedoTexture = tex;
    mat.metallic = 0;
    mat.roughness = 0.42;
    mat.environmentIntensity = 0.7;
    t.material = mat;
    t.receiveShadows = true;
    t.isPickable = true;
    t.metadata = { table: true };
  }

  private buildMarkers(): void {
    const mk = (name: string, color: Color3, alpha: number) => {
      const m = new StandardMaterial(name, this.scene);
      m.diffuseColor = Color3.Black(); m.specularColor = Color3.Black();
      m.emissiveColor = color; m.alpha = alpha; m.disableLighting = true;
      return m;
    };
    this.hoverRing = CreateTorus('hover', { diameter: this.S * 0.86, thickness: this.S * 0.05, tessellation: 48 }, this.scene);
    this.hoverRing.material = mk('hoverMat', new Color3(0.95, 0.78, 0.35), 0.85);
    this.selectRing = CreateTorus('select', { diameter: this.S * 0.86, thickness: this.S * 0.04, tessellation: 48 }, this.scene);
    this.selectRing.material = mk('selMat', new Color3(0.98, 0.9, 0.6), 0.6);
    this.checkRing = CreateTorus('check', { diameter: this.S * 0.9, thickness: this.S * 0.07, tessellation: 48 }, this.scene);
    this.checkRing.material = mk('checkMat', new Color3(0.95, 0.15, 0.1), 0.75);
    for (const r of [this.hoverRing, this.selectRing, this.checkRing]) { r.isPickable = false; r.setEnabled(false); }
    const lm = mk('lastMat', new Color3(0.95, 0.75, 0.3), 0.18);
    for (let i = 0; i < 2; i++) {
      const d = CreateDisc(`last${i}`, { radius: this.S * 0.5, tessellation: 4 }, this.scene);
      d.rotation.x = Math.PI / 2;
      d.rotation.y = Math.atan2(this.fwd.x, this.fwd.z) + Math.PI / 4;
      d.bakeCurrentTransformIntoVertices();
      d.material = lm; d.isPickable = false; d.setEnabled(false);
      this.lastMoveMarks.push(d);
    }
  }

  private placeMarker(m: AbstractMesh, sq: Sq | null, lift = 0.0012): void {
    if (!sq) { m.setEnabled(false); return; }
    m.position = this.squarePos(sq); m.position.y += lift; m.setEnabled(true);
  }

  // ---------------------------------------------------------------- camera

  private buildCamera(canvas: HTMLCanvasElement): void {
    const c = new ArcRotateCamera('cam', 0, 0.95, 1, this.center.clone(), this.scene);
    c.minZ = 0.01; c.maxZ = 100;
    c.lowerBetaLimit = 0.05; c.upperBetaLimit = 1.42;
    c.lowerRadiusLimit = this.S * 5; c.upperRadiusLimit = this.S * 40;
    c.wheelDeltaPercentage = 0.01; c.pinchDeltaPercentage = 0.004;
    c.panningSensibility = 0; // keep the board centred
    c.inertia = 0.85;
    c.attachControl(canvas, true);
    this.camera = c;
    this.setCameraView('three-quarter', false);
  }

  private baseAlpha(): number {
    const f = this.orientation === 'w' ? this.fwd : this.fwd.scale(-1);
    return Math.atan2(-f.z, -f.x);
  }

  private fitRadius(beta: number): number {
    const c = this.camera;
    const aspect = this.engine.getAspectRatio(c);
    const hf = Math.atan(Math.tan(c.fov / 2) * Math.min(aspect, 1));
    const half = this.S * (6.5 + 1.6 * Math.sin(beta));
    return half / Math.tan(hf);
  }

  private fitCamera(): void { this.camera.radius = this.fitRadius(this.camera.beta); }

  setCameraView(v: CameraView, animate = true): void {
    const beta = v === 'top' ? 0.06 : v === 'eye' ? 1.22 : 0.92;
    const alpha = this.baseAlpha();
    const radius = v === 'eye' ? this.fitRadius(beta) * 0.8 : this.fitRadius(beta);
    if (!animate) { Object.assign(this.camera, { alpha, beta, radius }); return; }
    const c = this.camera, a0 = c.alpha, b0 = c.beta, r0 = c.radius;
    let da = (alpha - a0) % (2 * Math.PI); if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    let t = 0;
    const obs = this.scene.onBeforeRenderObservable.add(() => {
      t = Math.min(1, t + this.engine.getDeltaTime() / 700);
      const e = easeInOut(t);
      c.alpha = a0 + da * e; c.beta = b0 + (beta - b0) * e; c.radius = r0 + (radius - r0) * e;
      if (t >= 1) this.scene.onBeforeRenderObservable.remove(obs);
    });
  }

  setOrientation(side: 'w' | 'b'): void { this.orientation = side; this.setCameraView('three-quarter'); }

  // ---------------------------------------------------------------- quality

  setQuality(q: Quality): void {
    this.quality = q;
    const dpr = Math.min(devicePixelRatio || 1, q === 'high' ? 2 : q === 'medium' ? 1.5 : 1);
    this.engine.setHardwareScalingLevel(1 / dpr);

    this.shadows?.dispose();
    const size = q === 'high' ? 2048 : 1024;
    const sg = new ShadowGenerator(size, this.sun);
    if (q === 'low') {
      sg.usePercentageCloserFiltering = true;
      sg.filteringQuality = ShadowGenerator.QUALITY_LOW;
    } else {
      // Penumbra widens with distance from the caster: a lifted piece's shadow softens and spreads.
      sg.useContactHardeningShadow = true;
      sg.contactHardeningLightSizeUVRatio = q === 'high' ? 0.05 : 0.035;
      sg.filteringQuality = q === 'high' ? ShadowGenerator.QUALITY_HIGH : ShadowGenerator.QUALITY_MEDIUM;
    }
    sg.bias = 0.0004;
    sg.normalBias = 0.004;
    sg.transparencyShadow = true;
    for (const p of this.all) for (const m of p.meshes) sg.addShadowCaster(m, false);
    this.shadows = sg;

    // Pawn tops use glass-like transmission: costly refraction pass, off on low.
    for (const mat of this.scene.materials) {
      if (mat instanceof PBRMaterial && mat.subSurface.isRefractionEnabled !== undefined && /Pawn_Top/i.test(mat.name)) {
        mat.subSurface.isRefractionEnabled = q !== 'low';
      }
    }

    this.pipeline?.dispose();
    this.pipeline = undefined;
    if (q !== 'low') {
      const p = new DefaultRenderingPipeline('pp', true, this.scene, [this.camera]);
      p.samples = q === 'high' ? 4 : 1;
      p.fxaaEnabled = q !== 'high';
      p.bloomEnabled = q === 'high';
      p.bloomThreshold = 0.85; p.bloomWeight = 0.18; p.bloomKernel = 48; p.bloomScale = 0.5;
      p.imageProcessingEnabled = false; // keep scene-level tone mapping
      this.pipeline = p;
    }
    this.perf?.reset();
  }

  // ---------------------------------------------------------------- moves

  /** Show a move that was decided elsewhere (engine, network, undo). Animated. */
  async animateMove(m: {
    from: Sq; to: Sq; captureSquare?: Sq; castle?: { rookFrom: Sq; rookTo: Sq }; promotion?: string; color: 'w' | 'b';
  }, fromGesture = false): Promise<void> {
    const p = this.pieces.get(m.from);
    if (!p) return;
    const jobs: Promise<void>[] = [];
    if (m.captureSquare) {
      const victim = this.pieces.get(m.captureSquare);
      if (victim && victim !== p) { this.pieces.delete(m.captureSquare); jobs.push(this.toGraveyard(victim)); }
    }
    this.pieces.delete(m.from);
    this.pieces.set(m.to, p);
    if (!fromGesture) {
      const knight = p.code[1] === 'n';
      jobs.push(this.tweenTo(p.node, this.squarePos(m.to), 0.42, this.S * (knight ? 1.3 : 0.6)));
    }
    if (m.castle) {
      const rook = this.pieces.get(m.castle.rookFrom);
      if (rook) {
        this.pieces.delete(m.castle.rookFrom); this.pieces.set(m.castle.rookTo, rook);
        jobs.push(this.tweenTo(rook.node, this.squarePos(m.castle.rookTo), 0.5, this.S * 0.8, 0.12));
      }
    }
    this.placeMarker(this.lastMoveMarks[0]!, m.from);
    this.placeMarker(this.lastMoveMarks[1]!, m.to);
    await Promise.all(jobs);
    if (m.promotion) this.promote(m.to, `${m.color}${m.promotion}` as PieceCode);
  }

  private promote(sq: Sq, code: PieceCode): void {
    const old = this.pieces.get(sq);
    const tpl = this.templates.get(code);
    if (!old || !tpl) return;
    old.node.setEnabled(false);
    const clone = tpl.clone(`promo_${code}_${sq}`, null, false)!;
    clone.position = this.squarePos(sq);
    clone.rotationQuaternion = Quaternion.Identity();
    clone.setEnabled(true);
    const meshes = clone.getChildMeshes(false);
    const pn: PieceNode = { node: clone, code, home: sq, meshes, promoted: true };
    for (const mm of meshes) { this.meshToPiece.set(mm, pn); this.shadows.addShadowCaster(mm, false); mm.isPickable = true; }
    old.node.position = this.graveyardPos(old.code[0] as 'w' | 'b', this.captured[old.code[0] as 'w' | 'b']++);
    old.node.setEnabled(true);
    this.pieces.set(sq, pn);
    this.all.push(pn);
  }

  private graveyardPos(color: 'w' | 'b', i: number): Vector3 {
    // Captured white pieces rest on black's right, black pieces on white's right.
    const side = color === 'b' ? 1 : -1;
    const col = Math.floor(i / 8), row = i % 8;
    const base = this.center.add(this.right.scale(side * (5.3 + col * 0.9) * this.S));
    const p = base.add(this.fwd.scale(side * -(3.5 - row) * this.S));
    p.y = this.scene.meshes.find((m) => m.metadata?.table)?.position.y ?? this.topY;
    return p;
  }

  private toGraveyard(p: PieceNode): Promise<void> {
    const color = p.code[0] as 'w' | 'b';
    const dest = this.graveyardPos(color, this.captured[color]++);
    return this.tweenTo(p.node, dest, 0.55, this.S * 1.1, 0.08);
  }

  private tweenTo(node: TransformNode, to: Vector3, dur: number, arc: number, delay = 0): Promise<void> {
    return new Promise((done) => {
      const start = () => this.tweens.push({ node, from: node.position.clone(), to, t: 0, dur, arc, ease: easeInOut, done });
      if (delay > 0) setTimeout(start, delay * 1000); else start();
    });
  }

  /** Put every piece back on its home square (new game). */
  reset(): void {
    this.tweens = [];
    this.pieces.clear();
    this.captured = { w: 0, b: 0 };
    for (const p of [...this.all]) {
      if (p.promoted) {
        for (const m of p.meshes) this.meshToPiece.delete(m);
        p.node.dispose();
        this.all.splice(this.all.indexOf(p), 1);
        continue;
      }
      p.node.setEnabled(true);
      p.node.position = this.squarePos(p.home);
      p.node.rotationQuaternion = Quaternion.Identity();
      this.pieces.set(p.home, p);
    }
    for (const m of this.lastMoveMarks) m.setEnabled(false);
    this.clearSelection();
    this.setCheck(null);
  }

  setCheck(kingSq: Sq | null): void { this.placeMarker(this.checkRing, kingSq, 0.002); }

  // ---------------------------------------------------------------- gestures

  bindGestures(h: GestureHandlers): void { this.handlers = h; }

  private pick(x: number, y: number): { piece?: PieceNode; sq: Sq | null; point?: Vector3 } {
    const hit = this.scene.pick(x, y, (m) => this.meshToPiece.has(m) || !!m.metadata?.board || !!m.metadata?.table);
    const piece = hit?.pickedMesh ? this.meshToPiece.get(hit.pickedMesh) : undefined;
    if (piece) return { piece, sq: this.sqOf(piece) };
    const point = this.boardPoint(x, y);
    return { sq: point ? this.squareAt(point) : null, point: point ?? undefined };
  }

  private sqOf(p: PieceNode): Sq | null {
    for (const [sq, q] of this.pieces) if (q === p) return sq;
    return null;
  }

  /** Pointer ray intersected with the board surface plane. */
  private boardPoint(x: number, y: number): Vector3 | null {
    const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), this.camera);
    const plane = Plane.FromPositionAndNormal(new Vector3(0, this.topY, 0), Vector3.Up());
    const d = ray.intersectsPlane(plane);
    return d == null ? null : ray.origin.add(ray.direction.scale(d));
  }

  private onPointer(pi: PointerInfo): void {
    const h = this.handlers;
    if (!h) return;
    const e = pi.event as PointerEvent;
    const x = this.scene.pointerX, y = this.scene.pointerY;

    if (pi.type === PointerEventTypes.POINTERDOWN) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const hit = this.pick(x, y);
      // Tap-to-move: second tap on a highlighted square.
      if (this.selected && hit.sq && this.selected.targets.includes(hit.sq) && (!hit.piece || hit.sq !== this.selected.from)) {
        const { from } = this.selected; const to = hit.sq;
        this.clearSelection();
        this.lastGestureWasDrag = false;
        h.onMove(from, to);
        return;
      }
      if (hit.piece && hit.sq && h.canPick(hit.sq) && !this.isAnimating(hit.piece)) {
        const targets = h.targets(hit.sq);
        this.camera.detachControl();
        const pos = hit.piece.node.position.clone();
        this.drag = {
          p: hit.piece, from: hit.sq, targets, startX: x, startY: y, moved: false,
          target: pos.clone(), vel: Vector3.Zero(), prev: pos.clone(), tilt: Quaternion.Identity(), pointerId: e.pointerId,
        };
        this.showSelection(hit.piece, hit.sq, targets);
        h.onPickUp?.(hit.sq);
      } else {
        this.clearSelection();
      }
      return;
    }

    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;

    if (pi.type === PointerEventTypes.POINTERMOVE) {
      if (!d.moved && Math.hypot(x - d.startX, y - d.startY) > 6) d.moved = true;
      if (!d.moved) return;
      const pt = this.boardPoint(x, y);
      if (!pt) return;
      // Lift so the piece floats above the finger's square; touch lifts higher so it is not hidden.
      const lift = this.S * (e.pointerType === 'touch' ? 1.25 : 0.8);
      d.target = new Vector3(pt.x, this.topY + lift, pt.z);
      if (e.pointerType === 'touch') d.target.addInPlace(this.fwdForView().scale(this.S * 0.35));
      const over = this.squareAt(pt);
      this.placeMarker(this.hoverRing, over && d.targets.includes(over) ? over : null, 0.002);
      return;
    }

    if (pi.type === PointerEventTypes.POINTERUP) {
      this.camera.attachControl(this.engine.getRenderingCanvas()!, true);
      this.drag = undefined;
      this.hoverRing.setEnabled(false);
      if (!d.moved) {
        // A tap without drag: keep it selected for tap-to-move.
        d.p.node.rotationQuaternion = Quaternion.Identity();
        return;
      }
      const pt = this.boardPoint(x, y);
      const to = pt ? this.squareAt(pt) : null;
      const speed = d.vel.length() / this.S;
      if (to && to !== d.from && d.targets.includes(to)) {
        this.clearSelection();
        this.settle(d.p, to, speed).then(() => h.onDrop?.(speed));
        this.lastGestureWasDrag = true;
        h.onMove(d.from, to);
      } else {
        // Illegal or same square: the piece returns where it was.
        this.settle(d.p, d.from, speed).then(() => h.onDrop?.(speed * 0.5));
        if (to !== d.from) this.clearSelection();
      }
    }
  }

  private fwdForView(): Vector3 { return this.orientation === 'w' ? this.fwd : this.fwd.scale(-1); }

  private settle(p: PieceNode, sq: Sq, _speed: number): Promise<void> {
    return new Promise((done) => {
      this.tweens.push({ node: p.node, from: p.node.position.clone(), to: this.squarePos(sq), t: 0, dur: 0.16, arc: 0, ease: easeOut, done });
    });
  }

  private isAnimating(p: PieceNode): boolean { return this.tweens.some((t) => t.node === p.node); }

  private showSelection(p: PieceNode, from: Sq, targets: Sq[]): void {
    this.clearSelection();
    this.selected = { p, from, targets };
    this.placeMarker(this.selectRing, from, 0.0015);
    if (!this.showHints) return;
    const mat = this.scene.getMaterialByName('hintMat') ?? (() => {
      const m = new StandardMaterial('hintMat', this.scene);
      m.disableLighting = true; m.emissiveColor = new Color3(0.98, 0.86, 0.5); m.alpha = 0.55;
      return m;
    })();
    for (const t of targets) {
      const occupied = this.pieces.has(t);
      const m = occupied
        ? CreateTorus('hintCap', { diameter: this.S * 0.92, thickness: this.S * 0.03, tessellation: 40 }, this.scene)
        : CreateDisc('hint', { radius: this.S * 0.14, tessellation: 24 }, this.scene);
      if (!occupied) m.rotation.x = Math.PI / 2;
      m.material = mat; m.isPickable = false;
      this.placeMarker(m, t, 0.0014);
      this.hintMeshes.push(m);
    }
  }

  clearSelection(): void {
    this.selected = undefined;
    this.selectRing?.setEnabled(false);
    for (const m of this.hintMeshes) m.dispose();
    this.hintMeshes = [];
  }

  // ---------------------------------------------------------------- frame

  private tick(dt: number): void {
    if (dt <= 0) dt = 1 / 60;
    if (dt > 0.1) dt = 0.1;
    // Tweens.
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i]!;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const e = tw.ease(tw.t);
      const p = Vector3.Lerp(tw.from, tw.to, e);
      p.y += Math.sin(Math.PI * tw.t) * tw.arc;
      tw.node.position.copyFrom(p);
      if (tw.node.rotationQuaternion) Quaternion.SlerpToRef(tw.node.rotationQuaternion, Quaternion.Identity(), 1 - Math.exp(-dt * 18), tw.node.rotationQuaternion);
      if (tw.t >= 1) { this.tweens.splice(i, 1); tw.done(); }
    }
    // Dragged piece: critically damped follow + inertial tilt (top lags behind the motion).
    const d = this.drag;
    if (d && d.moved) {
      const n = d.p.node;
      const k = 1 - Math.exp(-dt * 22);
      const next = Vector3.Lerp(n.position, d.target, k);
      const v = next.subtract(n.position).scale(1 / dt);
      d.vel = Vector3.Lerp(d.vel, v, 1 - Math.exp(-dt * 12));
      n.position.copyFrom(next);
      const flat = new Vector3(d.vel.x, 0, d.vel.z);
      const speed = flat.length();
      const maxTilt = 0.32;
      const angle = Math.min(maxTilt, speed / this.S * 0.045);
      const q = speed > 1e-4 ? Quaternion.RotationAxis(Vector3.Cross(flat, Vector3.Up()).normalize(), angle) : Quaternion.Identity();
      Quaternion.SlerpToRef(n.rotationQuaternion!, q, 1 - Math.exp(-dt * 14), n.rotationQuaternion!);
    }
  }

  /** CSS-pixel screen position of a point above a square (tests, tutorials). */
  screenPos(sq: Sq, height = 0): { x: number; y: number } {
    const p = this.squarePos(sq); p.y += height;
    const e = this.engine;
    const vp = this.camera.viewport.toGlobal(e.getRenderWidth(), e.getRenderHeight());
    const v = Vector3.Project(p, Matrix.Identity(), this.scene.getTransformMatrix(), vp);
    const scale = e.getHardwareScalingLevel();
    return { x: v.x * scale, y: v.y * scale };
  }

  /** Numbers for the HUD. */
  stats() { return { ...this.perf.sample(), backend: this.backend, quality: this.quality }; }
}
