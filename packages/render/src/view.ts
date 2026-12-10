/**
 * ChessView: the 3D table. It renders state and gestures; it never decides
 * whether a move is legal. The app asks chess-core and tells the view what to show.
 *
 * Rendering is on demand: when nothing moves, no frame is drawn (no heat, no battery),
 * so a quiet position costs nothing while the player thinks.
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
import { SpotLight } from '@babylonjs/core/Lights/spotLight.js';
import type { ShadowLight } from '@babylonjs/core/Lights/shadowLight.js';
import { PointLight } from '@babylonjs/core/Lights/pointLight.js';
import { ContactShadows, studioHdrUrl } from './cinema.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration.js';
import { ColorCurves } from '@babylonjs/core/Materials/colorCurves.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import { DepthOfFieldEffectBlurLevel } from '@babylonjs/core/PostProcesses/depthOfFieldEffect.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { PointerEventTypes, type PointerInfo } from '@babylonjs/core/Events/pointerEvents.js';
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression.js';
import '@babylonjs/core/Culling/ray.js';
import { loadPack, type PieceCode, type PackManifest } from './pack.js';
import { PerfMonitor } from './perf.js';
import { BOARDS, boardById, buildBoard, type BuiltBoard, type BoardTheme } from './boards.js';
import { FinishManager, finishById } from './sets.js';
import { buildVenue, venueById, venueToWorld, type BuiltVenue, type VenueId, type LightingPreset as VenueLighting } from './venues.js';
import { Clock3D, type ClockFace } from './clock3d.js';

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
  /** Use the pack's light model (phones). */
  lite?: boolean;
  /** Self-hosted meshopt decoder for packs compressed with EXT_meshopt_compression. */
  meshoptDecoderUrl?: string;
  venue?: VenueId;
  board?: string;
  finish?: string;
  /** Cinematic extras (studio environment, relief maps, contact shadows, film post). Off = the plain, proven look. */
  cinema?: boolean;
  /** Last resort: ask for a WebGL1 context (some drivers fail only on WebGL2). */
  webgl1?: boolean;
  onProgress?: (label: string, loaded: number, total: number) => void;
}

/** A piece came to rest: drives the sound and haptics. `force` is about 0.4..1.6. */
export type LandHandler = (e: { code: PieceCode; surface: 'board' | 'table'; force: number; topple?: boolean }) => void;

export interface GestureHandlers {
  /** May the player pick up the piece on this square? */
  canPick(sq: Sq): boolean;
  /** Legal destinations for highlighting and drop validation. */
  targets(sq: Sq): Sq[];
  /** Player released on a legal square. The view has already placed the piece there. */
  onMove(from: Sq, to: Sq): void;
  onPickUp?(sq: Sq): void;
  onDrop?(speed: number): void;
  /** The player tapped the 3D clock. */
  onClockTap?(): void;
}

interface Wobble { axis: Vector3; amp: number; t: number }

interface PieceNode {
  node: TransformNode; code: PieceCode; home: Sq; meshes: AbstractMesh[];
  promoted?: boolean; wobble?: Wobble; baseY?: number;
  /** Resting orientation: a slight human yaw, never perfectly aligned. */
  rest: Quaternion;
}

interface Tween {
  node: TransformNode; from: Vector3; to: Vector3; t: number; dur: number; arc: number;
  ease: (t: number) => number; done: () => void; rest?: Quaternion;
  /** Optional rotation animation. */
  rot?: { from: Quaternion; to: Quaternion };
  /** Rigid rotation about a pivot on the board (king fall): position and rotation follow one angle. */
  pivot?: { p: Vector3; rel: Vector3; axis: Vector3; angle: number; base: Quaternion };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeTopple = (t: number) => {
  // Falls with gravity, one small bounce on the felt.
  if (t < 0.72) { const u = t / 0.72; return u * u; }
  const u = (t - 0.72) / 0.28;
  return 1 - Math.sin(u * Math.PI) * 0.06;
};
export const isMobile = () => matchMedia('(pointer: coarse)').matches;

export class ChessView {
  readonly kind = '3d' as const;
  engine!: AbstractEngine;
  scene!: Scene;
  camera!: ArcRotateCamera;
  perf!: PerfMonitor;
  backend: 'WebGPU' | 'WebGL2' | 'WebGL1' = 'WebGL2';
  manifest!: PackManifest;
  quality: Quality = 'high';
  showHints = false;
  /** True when the last player move came from a drag (piece already on its square). */
  lastGestureWasDrag = false;
  /** Called whenever a piece lands on the board or the table. */
  onLand?: LandHandler;
  clock?: Clock3D;
  venueId: VenueId = 'study';
  boardId = BOARDS[0]!.id;
  /** Model triangles in use (lite or full), for the HUD. */
  lite = false;

  /** Key light: a soft spotlight whose pool makes the board the bright hero of the frame. */
  /** Cinematic extras on. Each one that throws on a given GPU turns itself off instead of failing 3D. */
  cinema = true;
  private sun!: ShadowLight;
  /** Rim light on the pieces only (separation of dark pieces from dark squares). */
  private rim!: DirectionalLight;
  /** Soft fill from the player's side, pieces only: faces toward the camera never go muddy. */
  private fill!: DirectionalLight;
  private practicals: PointLight[] = [];
  private contact?: ContactShadows;
  private env!: HDRCubeTexture;
  private studioEnvs = new Map<string, HDRCubeTexture>();
  private keyDir = new Vector3(0, -1, 0);
  private shadows!: ShadowGenerator;
  private pipeline?: DefaultRenderingPipeline;
  private pieces = new Map<Sq, PieceNode>();
  private all: PieceNode[] = [];
  private meshToPiece = new Map<AbstractMesh, PieceNode>();
  private templates = new Map<PieceCode, TransformNode>();
  private tweens: Tween[] = [];
  private captured: Record<'w' | 'b', number> = { w: 0, b: 0 };
  private finishes!: FinishManager;
  private board?: BuiltBoard;
  private venue?: BuiltVenue;
  private tableY = 0;
  private lastPosition = new Map<string, string>();
  private names: [string, string] = ['الأبيض', 'الأسود'];

  // Board frame, computed from the model.
  private center = Vector3.Zero();
  private fwd = new Vector3(0, 0, 1);
  private right = new Vector3(1, 0, 0);
  private S = 0.06;
  private topY = 0;
  private orientation: 'w' | 'b' = 'w';

  // Render-on-demand state.
  private dirtyUntil = 0;
  private lastTick = 0;
  private showcase = false;
  private camAnim = false;
  private camAnimId = 0;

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
    this.engine = await this.createEngine(o, o.backend ?? 'auto');
    const scene = (this.scene = new Scene(this.engine));
    scene.clearColor = new Color4(0.035, 0.028, 0.024, 1);
    scene.skipPointerMovePicking = true;
    scene.autoClearDepthAndStencil = true;
    this.perf = new PerfMonitor(this.engine, scene);
    this.lite = !!o.lite;
    this.cinema = o.cinema !== false;

    // Image-based lighting from the HDRI, prefiltered once on the GPU. Rooms hide the sky.
    o.onProgress?.('hdri', 0, 1);
    const env = (this.env = new HDRCubeTexture(o.hdrUrl, scene, 128, false, true, false, true));
    scene.environmentTexture = env;

    const ip = scene.imageProcessingConfiguration;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.vignetteEnabled = true;
    // Film grade: slightly restrained saturation, cool shadows against warm highlights.
    const curves = new ColorCurves();
    curves.globalSaturation = -14;
    curves.shadowsHue = 205; curves.shadowsDensity = 18; curves.shadowsSaturation = 22;
    curves.highlightsHue = 40; curves.highlightsDensity = 10; curves.highlightsSaturation = 10;
    ip.colorCurves = curves; ip.colorCurvesEnabled = true;
    ip.vignetteWeight = 1.6;
    ip.vignetteColor = new Color4(0, 0, 0, 0);

    // Key light: the venue's lamp or spotlight. The only light, and the only shadow caster.
    // Cinematic: a soft spot pool. Plain: the original single directional key light.
    this.sun = this.cinema
      ? new SpotLight('key', new Vector3(0, 1.5, 0), new Vector3(0, -1, 0), 1, 1.6, scene)
      : new DirectionalLight('key', new Vector3(-0.45, -1, 0.55).normalize(), scene);
    if (!this.cinema) (this.sun as DirectionalLight).autoCalcShadowZBounds = true;
    this.rim = new DirectionalLight('rim', new Vector3(0, -0.6, 1).normalize(), scene);
    this.rim.intensity = 0;
    this.fill = new DirectionalLight('fill', new Vector3(0, -0.5, 1).normalize(), scene);
    this.fill.intensity = 0;
    // Plain mode: only the key light, as before the cinematic pass (fewer lights in every shader).
    if (!this.cinema) { this.rim.setEnabled(false); this.fill.setEnabled(false); }

    o.onProgress?.('pack', 0, 1);
    if (o.meshoptDecoderUrl) MeshoptCompression.Configuration = { decoder: { url: o.meshoptDecoderUrl } };
    const { manifest, container } = await loadPack(scene, o.packUrl, (l, t) => o.onProgress?.('pack', l, t), o.lite);
    this.manifest = manifest;
    container.addAllToScene();
    this.buildPieces(manifest, container.rootNodes as TransformNode[]);
    const pieceMats = new Set<PBRMaterial>();
    for (const p of this.all) for (const m of p.meshes) if (m.material instanceof PBRMaterial) pieceMats.add(m.material);
    this.finishes = new FinishManager(scene, [...pieceMats], () => this.quality === 'high', () => this.cinema && this.quality !== 'low');
    // The rim light touches the pieces only: the board and table keep their pool of key light.
    for (const p of this.all) for (const m of p.meshes) { this.rim.includedOnlyMeshes.push(m); this.fill.includedOnlyMeshes.push(m); }
    if (this.cinema) { try { this.contact = new ContactShadows(scene); } catch (e) { console.warn('[arab-chess] contact shadows off', e); this.contact = undefined; } }
    this.buildMarkers();
    this.buildCamera(o.canvas);
    this.setQuality(o.quality ?? (isMobile() ? 'medium' : 'high'), false);
    o.onProgress?.('venue', 0, 1);
    this.setBoard(o.board ?? BOARDS[0]!.id, false);
    this.setVenue(o.venue ?? 'study');
    this.setFinish(o.finish ?? 'boxwood');

    scene.onBeforeRenderObservable.add(() => {
      this.tick();
      try { this.updateContactShadows(); } catch (e) { console.warn('[arab-chess] contact shadows off', e); this.contact?.dispose(); this.contact = undefined; }
      // Focus follows the board centre as the camera moves.
      if (this.pipeline?.depthOfFieldEnabled) this.pipeline.depthOfField.focusDistance = Vector3.Distance(this.camera.position, this.center) * 1000;
    });
    scene.onPointerObservable.add((pi) => this.onPointer(pi));
    const canvas = o.canvas;
    const wake = () => this.requestRender(400);
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) canvas.addEventListener(ev, wake, { passive: true });
    this.camera.onViewMatrixChangedObservable.add(() => this.requestRender(120));
    this.engine.runRenderLoop(() => {
      if (this.needsFrame()) scene.render();
    });
    addEventListener('resize', () => { this.engine.resize(); this.fitCamera(); this.requestRender(300); });
    document.addEventListener('visibilitychange', () => { this.perf.reset(); this.requestRender(500); });
    await scene.whenReadyAsync();
    this.requestRender(1500);
  }

  /**
   * WebGPU first on desktop, WebGL2 on phones (more mature drivers there). A canvas that
   * once handed out a WebGPU context can never give a WebGL one, so a failed WebGPU attempt
   * swaps in a fresh canvas before falling back. WebGL is then tried with progressively
   * more forgiving options before giving up.
   */
  private async createEngine(o: ViewOptions, want: 'auto' | 'webgpu' | 'webgl2'): Promise<AbstractEngine> {
    const tryGpu = want === 'webgpu' || (want === 'auto' && !isMobile());
    if (tryGpu) {
      try {
        if (await WebGPUEngine.IsSupportedAsync) {
          const e = new WebGPUEngine(o.canvas, { antialias: true, adaptToDeviceRatio: false, stencil: true, powerPreference: 'high-performance' });
          await e.initAsync();
          this.backend = 'WebGPU';
          return e;
        }
      } catch (err) {
        console.warn('[arab-chess] WebGPU init failed, falling back to WebGL', err);
        o.canvas = freshCanvas(o.canvas);
      }
    }
    const attempts: Array<Record<string, unknown>> = o.webgl1 ? [{ disableWebGL2Support: true, preserveDrawingBuffer: false }, { disableWebGL2Support: true }] : [
      { stencil: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' },
      { stencil: true, preserveDrawingBuffer: false },
      { preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: false },
    ];
    let last: unknown;
    for (let i = 0; i < attempts.length; i++) {
      try {
        const e = new Engine(o.canvas, o.webgl1 ? false : i < 2, attempts[i]!, false);
        this.backend = e.webGLVersion >= 2 ? 'WebGL2' : 'WebGL1';
        return e;
      } catch (err) {
        last = err;
        console.warn('[arab-chess] WebGL attempt failed', i, err);
        o.canvas = freshCanvas(o.canvas);
      }
    }
    throw last instanceof Error ? last : new Error('WebGL not supported');
  }

  // ---------------------------------------------------------------- render on demand

  /** Keep drawing for at least `ms` milliseconds. */
  requestRender(ms = 0): void { this.dirtyUntil = Math.max(this.dirtyUntil, performance.now() + ms + 34); }

  /** Draw continuously (home screen showcase). */
  setShowcase(on: boolean): void {
    this.showcase = on;
    this.camera.useAutoRotationBehavior = false;
    if (on) {
      this.animateCamera(this.camera.alpha, 1.12, this.fitRadius(1.12) * 1.25, 1600);
    }
    this.requestRender(400);
  }

  get isIdle(): boolean { return !this.needsFrame(); }

  private active = true;

  /** Show or hide the 3D table. Hidden, it draws nothing (no battery cost). */
  setActive(on: boolean): void {
    this.active = on;
    const cv = this.engine.getRenderingCanvas();
    if (cv) cv.style.visibility = on ? 'visible' : 'hidden';
    if (on) { this.engine.resize(); this.fitCamera(); this.perf.reset(); this.requestRender(800); }
    else { this.drag = undefined; this.camera.attachControl(this.engine.getRenderingCanvas()!, true); }
  }

  /** Complete every running animation at once (switching to 2D mid-move). */
  finishAnimations(): void {
    const tw = this.tweens; this.tweens = [];
    for (const t of tw) {
      t.t = 1;
      if (t.pivot) this.applyPivot(t, 1);
      else { t.node.position.copyFrom(t.to); if (t.rot) t.node.rotationQuaternion = t.rot.to.clone(); else if (t.rest) t.node.rotationQuaternion = t.rest.clone(); }
      t.done();
    }
    for (const p of this.all) if (p.wobble) { p.wobble = undefined; p.node.rotationQuaternion = p.rest.clone(); if (p.baseY != null) p.node.position.y = p.baseY; }
    this.camAnimId++; this.camAnim = false;
  }

  /** 2D-only features, no-ops on the table. */
  private arrowMeshes: Mesh[] = [];
  private arrowMats = new Map<string, StandardMaterial>();
  private static ARROW_RGB: Record<string, [number, number, number]> = { green: [0.32, 0.78, 0.42], blue: [0.35, 0.6, 1], red: [0.95, 0.32, 0.25], gold: [1, 0.8, 0.35] };

  /**
   * Board arrows (best move, hints): a thin flat inlay lying on the board, slightly
   * translucent, with a slender head. Pieces stand over it, so it never hides a silhouette.
   */
  setArrows(list: { from: string; to: string; color?: string }[]): void {
    for (const m of this.arrowMeshes) m.dispose();
    this.arrowMeshes = [];
    for (const a of list) {
      if (a.from === a.to) continue;
      const p0 = this.squarePos(a.from as Sq), p1 = this.squarePos(a.to as Sq);
      const dx = p1.x - p0.x, dz = p1.z - p0.z, len = Math.hypot(dx, dz);
      const ux = dx / len, uz = dz / len, nx = -uz, nz = ux;
      const S = this.S;
      const w = S * 0.045, headW = S * 0.17, headL = S * 0.3;
      const start = S * 0.18, end = len - S * 0.12; // start off the piece base, stop short of the centre
      const shaftEnd = end - headL;
      const y = this.topY + S * 0.004;
      const P = (t: number, o: number) => [p0.x + ux * t + nx * o, y, p0.z + uz * t + nz * o];
      const pos = [...P(start, -w), ...P(start, w), ...P(shaftEnd, w), ...P(shaftEnd, -w), ...P(shaftEnd, -headW), ...P(shaftEnd, headW), ...P(end, 0)];
      const vd = new VertexData();
      vd.positions = pos;
      vd.indices = [0, 2, 1, 0, 3, 2, 4, 6, 5];
      vd.normals = Array.from({ length: 7 }, () => [0, 1, 0]).flat();
      const m = new Mesh(`arrow_${a.from}${a.to}`, this.scene);
      vd.applyToMesh(m);
      const key = a.color ?? 'green';
      let mat = this.arrowMats.get(key);
      if (!mat) {
        const c = ChessView.ARROW_RGB[key] ?? ChessView.ARROW_RGB.green!;
        mat = new StandardMaterial(`arrowMat_${key}`, this.scene);
        mat.diffuseColor = Color3.Black(); mat.specularColor = Color3.Black();
        mat.emissiveColor = new Color3(c[0], c[1], c[2]); mat.alpha = 0.62; mat.disableLighting = true;
        mat.backFaceCulling = false; mat.zOffset = -2;
        this.arrowMats.set(key, mat);
      }
      m.material = mat; m.isPickable = false;
      this.arrowMeshes.push(m);
    }
    this.requestRender(60);
  }
  setPremove(_f: string | null, _t: string | null): void { /* premoves are a 2D feature */ }

  private needsFrame(): boolean {
    if (!this.active) return false;
    const c = this.camera;
    return this.showcase || this.camAnim || this.tweens.length > 0 || !!this.drag
      || this.all.some((p) => p.wobble) || performance.now() < this.dirtyUntil
      || Math.abs(c.inertialAlphaOffset) + Math.abs(c.inertialBetaOffset) + Math.abs(c.inertialRadiusOffset) > 1e-5;
  }

  // ---------------------------------------------------------------- pieces

  private buildPieces(m: PackManifest, roots: TransformNode[]): void {
    const re = new RegExp(m.piecePattern);
    const groups = new Map<string, { code: PieceCode; parts: AbstractMesh[] }>();
    const nodes = roots.flatMap((r) => [r, ...r.getDescendants(false)]) as TransformNode[];
    for (const n of nodes) {
      if (m.boardNode && n.name === m.boardNode && n instanceof AbstractMesh) { n.setEnabled(false); n.isPickable = false; }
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

    const info = [...groups.values()].map((gr) => {
      let min = new Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
      for (const p of gr.parts) {
        p.computeWorldMatrix(true);
        const bb = p.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, bb.minimumWorld); max = Vector3.Maximize(max, bb.maximumWorld);
      }
      return { ...gr, c: min.add(max).scale(0.5), minY: min.y, height: max.y - min.y, radius: Math.max(max.x - min.x, max.z - min.z) / 2 };
    });
    this.topY = Math.min(...info.map((i) => i.minY));
    if (m.board) {
      this.S = m.board.squareSize;
      this.center = new Vector3(m.board.center[0], this.topY, m.board.center[1]);
      this.fwd = new Vector3(m.board.forward[0], 0, m.board.forward[1]).normalize();
    } else {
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
      node.position = new Vector3(i.c.x, this.topY, i.c.z);
      node.rotationQuaternion = Quaternion.Identity();
      for (const part of i.parts) {
        if (part.parent && i.parts.includes(part.parent as AbstractMesh)) continue;
        part.setParent(node);
      }
      const extra = yaw(i.code[0] as 'w' | 'b');
      if (extra) {
        const q = Quaternion.RotationAxis(Vector3.Up(), extra);
        for (const part of node.getChildren()) {
          const tn = part as TransformNode;
          tn.rotationQuaternion = q.multiply(tn.rotationQuaternion ?? Quaternion.FromEulerVector(tn.rotation));
          tn.position = tn.position.rotateByQuaternionToRef(q, new Vector3());
        }
      }
      node.position = this.squarePos(sq);
      const pn: PieceNode = { node, code: i.code, home: sq, meshes: i.parts, rest: Quaternion.Identity() };
      for (const mesh of i.parts) {
        mesh.isPickable = true;
        this.meshToPiece.set(mesh, pn);
      }
      node.metadata = { pieceHeight: i.height, radius: i.radius };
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

  private triangles(): number {
    let t = 0;
    for (const p of this.all) for (const m of p.meshes) t += (m.getTotalIndices?.() ?? 0) / 3;
    return Math.round(t);
  }
  /** Triangles of all 32 pieces (the dominant geometry). */
  get pieceTriangles(): number { return this.triangles(); }

  // ---------------------------------------------------------------- world: board, venue, finish

  setBoard(id: string, rebuildVenue = true): void {
    const theme: BoardTheme = boardById(id);
    this.boardId = theme.id;
    this.board?.dispose();
    const texSize = this.quality === 'high' ? 2048 : this.quality === 'medium' ? 1536 : 1024;
    this.board = buildBoard(this.scene, theme, { center: this.center, right: this.right, fwd: this.fwd, S: this.S, topY: this.topY }, texSize, this.cinema ? this.quality !== 'low' : this.quality === 'high', this.cinema ? (this.quality === 'high' ? 1024 : this.quality === 'medium' ? 512 : 0) : 0, this.cinema);
    this.tableY = this.board.bottomY;
    if (rebuildVenue && this.venue) this.setVenue(this.venueId);
    this.layoutTable(false);
    this.requestRender(600);
  }

  get boardSound(): 'wood' | 'stone' | 'vinyl' { return boardById(this.boardId).sound; }

  /**
   * Film lighting for a venue: a warm key spotlight from the room's lamp direction whose
   * soft pool holds the board, a studio environment painted for the room (reflections and
   * ambient light), a rim light on the pieces, and the room's practical lamps.
   */
  private applyLighting(L: VenueLighting): void {
    if (!this.cinema) {
      // The plain look: the original lighting, nothing added.
      this.sun.direction = L.keyDir.clone();
      this.sun.diffuse = L.keyColor; this.sun.specular = L.keyColor;
      this.sun.intensity = L.keyIntensity * 0.72;
      this.scene.environmentIntensity = L.envIntensity * 0.8;
      this.env.rotationY = L.envRotationY;
      const ip0 = this.scene.imageProcessingConfiguration;
      ip0.exposure = L.exposure; ip0.contrast = Math.min(L.contrast, 1.15);
      return;
    }
    const D = 1.5;
    const pool = L.pool ?? 0.62;
    this.keyDir = L.keyDir.clone();
    const target = new Vector3(this.center.x, this.tableY, this.center.z);
    this.sun.position = target.subtract(L.keyDir.scale(D));
    this.sun.direction = L.keyDir.clone();
    // Cone wider than the pool: the edge of the light is a long soft falloff, never a hard circle.
    const spot = this.sun as SpotLight;
    spot.angle = 2 * Math.atan(pool / D) * 1.35;
    spot.exponent = 1.4;
    this.sun.diffuse = L.keyColor; this.sun.specular = L.keyColor;
    // Physical falloff: intensity is in candela, so scale by the distance squared.
    this.sun.intensity = L.keyIntensity * D * D;
    this.sun.shadowMinZ = D * 0.55; this.sun.shadowMaxZ = D * 1.6;
    // Environment: the room's own studio light, or the downloaded HDRI if it cannot be built.
    let env: HDRCubeTexture = this.env;
    if (L.studio && this.cinema) {
      env = this.studioEnvs.get(this.venueId) ?? (() => {
        try {
          const t = new HDRCubeTexture(studioHdrUrl(L.studio!), this.scene, 128, false, true, false, true);
          this.studioEnvs.set(this.venueId, t);
          return t;
        } catch { return this.env; }
      })();
    }
    this.scene.environmentTexture = env;
    this.scene.environmentIntensity = L.envIntensity;
    env.rotationY = L.envRotationY;
    const ip = this.scene.imageProcessingConfiguration;
    ip.exposure = L.exposure; ip.contrast = L.contrast;
    ip.vignetteWeight = L.vignette ?? 1.8;
    // Rim light from behind the far side of the board.
    this.rim.diffuse = (L.rim?.color ?? new Color3(1, 0.9, 0.8)).scale(0.35);
    this.rim.specular = L.rim?.color ?? new Color3(1, 0.9, 0.8);
    this.rim.intensity = this.quality === 'low' ? 0 : L.rim?.intensity ?? 0.8;
    const fillC = L.fill?.color ?? new Color3(1, 0.95, 0.88);
    this.fill.diffuse = fillC; this.fill.specular = fillC.scale(0.12);
    this.fill.intensity = L.fill?.intensity ?? 0.9;
    this.aimRim();
    // Practical lamps: warm local light on the table and pieces, no shadows.
    for (const l of this.practicals) l.dispose();
    this.practicals = [];
    if (this.quality !== 'low' && this.cinema) {
      for (const pr of L.practicals ?? []) {
        const pos = venueToWorld({ center: this.center, fwd: this.fwd, tableY: this.tableY }, pr.p);
        const pl = new PointLight('practical', pos, this.scene);
        pl.diffuse = pr.color; pl.specular = pr.color.scale(0.6);
        pl.intensity = pr.intensity; pl.range = pr.range;
        this.practicals.push(pl);
      }
    }
  }

  private aimRim(): void {
    // Light travels from the far side of the board toward the player, from above.
    const toPlayer = this.fwdForView().scale(-1);
    this.rim.direction = toPlayer.scale(0.75).add(this.right.scale(0.25)).add(new Vector3(0, -0.62, 0)).normalize();
    this.fill.direction = toPlayer.scale(-0.8).add(this.right.scale(-0.3)).add(new Vector3(0, -0.45, 0)).normalize();
  }

  private updateContactShadows(): void {
    const cs = this.contact;
    if (!cs) return;
    const half = this.board?.half ?? this.S * 4.6;
    const list: { x: number; z: number; y: number; r: number; lift: number; h: number }[] = [];
    for (const p of this.all) {
      if (!p.node.isEnabled()) continue;
      const q = p.node.position;
      const lx = Math.abs((q.x - this.center.x) * this.right.x + (q.z - this.center.z) * this.right.z);
      const lz = Math.abs((q.x - this.center.x) * this.fwd.x + (q.z - this.center.z) * this.fwd.z);
      const onBoard = Math.max(lx, lz) < half;
      const surface = onBoard ? this.topY : this.tableY;
      const meta = p.node.metadata as { radius?: number; pieceHeight?: number } | undefined;
      list.push({ x: q.x, z: q.z, y: surface + this.S * 0.002, r: meta?.radius ?? this.S * 0.3, lift: Math.max(0, q.y - surface), h: meta?.pieceHeight ?? this.S * 1.5 });
    }
    cs.update(list);
  }

  setFinish(id: string): void {
    this.finishes.apply(finishById(id));
    this.requestRender(600);
  }
  get finishId(): string { return this.finishes.current; }
  get pieceBody(): 'wood' | 'stone' | 'metal' | 'plastic' { return finishById(this.finishes.current).body; }

  setVenue(id: VenueId): void {
    this.venueId = venueById(id).id;
    this.venue?.dispose();
    this.clock?.dispose();
    const v = (this.venue = buildVenue(this.venueId, {
      scene: this.scene, center: this.center, fwd: this.fwd, tableY: this.tableY,
      detail: this.quality === 'low' ? 0.5 : this.quality === 'medium' ? 0.75 : 1, rich: this.quality !== 'low',
    }));
    const L = v.lighting;
    this.applyLighting(L);
    this.scene.clearColor = L.clear;
    // The clock stands where the venue leaves room for it, facing the board.
    const spot = venueToWorld({ center: this.center, fwd: this.fwd, tableY: this.tableY }, v.clockSpot);
    this.clock = new Clock3D(this.scene, spot, this.fwd, this.clockFacing(), this.shadows);
    this.clock.onChange = () => this.requestRender(0);
    v.onPosition?.(this.lastPosition);
    v.setNames?.(this.names[0], this.names[1]);
    this.layoutTable(false);
    this.requestRender(1200);
  }

  get venueInfo() { return venueById(this.venueId); }

  /** Names on the venue's placards (hall). */
  setPlayerNames(white: string, black: string): void { this.names = [white, black]; this.venue?.setNames?.(white, black); this.requestRender(100); }

  setClockFace(f: ClockFace): void { this.clock?.setFace(f); }
  pressClock(side: 'w' | 'b'): void { this.clock?.press(side); this.requestRender(400); }

  // ---------------------------------------------------------------- markers

  private buildMarkers(): void {
    const mk = (name: string, color: Color3, alpha: number) => {
      const m = new StandardMaterial(name, this.scene);
      m.diffuseColor = Color3.Black(); m.specularColor = Color3.Black();
      m.emissiveColor = color; m.alpha = alpha; m.disableLighting = true;
      return m;
    };
    this.hoverRing = CreateTorus('hover', { diameter: this.S * 0.86, thickness: this.S * 0.05, tessellation: 48 }, this.scene);
    this.hoverRing.material = mk('hoverMat', new Color3(0.95, 0.78, 0.35), 0.85);
    this.selectRing = CreateTorus('select', { diameter: this.S * 0.86, thickness: this.S * 0.035, tessellation: 48 }, this.scene);
    this.selectRing.material = mk('selMat', new Color3(0.98, 0.9, 0.6), 0.55);
    this.checkRing = CreateTorus('check', { diameter: this.S * 0.9, thickness: this.S * 0.07, tessellation: 48 }, this.scene);
    this.checkRing.material = mk('checkMat', new Color3(0.95, 0.15, 0.1), 0.75);
    for (const r of [this.hoverRing, this.selectRing, this.checkRing]) { r.isPickable = false; r.setEnabled(false); }
    const lm = mk('lastMat', new Color3(0.95, 0.75, 0.3), 0.16);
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
    this.requestRender(60);
  }

  // ---------------------------------------------------------------- camera

  private buildCamera(canvas: HTMLCanvasElement): void {
    const c = new ArcRotateCamera('cam', 0, 0.95, 1, this.center.clone(), this.scene);
    c.minZ = 0.01; c.maxZ = 60;
    c.fov = 0.75;
    c.lowerBetaLimit = 0.05; c.upperBetaLimit = 1.4;
    c.lowerRadiusLimit = this.S * 9; c.upperRadiusLimit = this.S * 30;
    c.wheelDeltaPercentage = 0.01; c.pinchDeltaPercentage = 0.004;
    c.panningSensibility = 0;
    c.inertia = 0.85;
    c.attachControl(canvas, true);
    this.camera = c;
    this.updateZoomLimits();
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
    // Leave room for the clock and captured pieces on wide screens; frame the board tight on phones.
    const half = aspect > 1.2 ? this.S * 6.6 + this.S * 1.4 * Math.sin(beta)
      : aspect < 0.8 ? this.S * 4.85 + this.S * 0.9 * Math.sin(beta)
      : this.S * 5.6 + this.S * 1.4 * Math.sin(beta);
    return half / Math.tan(hf);
  }

  private fitCamera(): void {
    this.updateZoomLimits();
    if (!this.showcase && !this.camAnim) this.camera.radius = this.fitRadius(this.camera.beta);
  }

  /**
   * Zoom range follows the screen: never closer than about 62% of the framing distance
   * (the lens stays well clear of the pieces, no near-plane clipping) and never farther
   * than the room allows (walls stay out of the way). The beta range keeps the camera
   * above the table edge.
   */
  private updateZoomLimits(): void {
    const c = this.camera;
    const fit = this.fitRadius(0.9);
    c.lowerRadiusLimit = Math.max(this.S * 9, fit * 0.62);
    c.upperRadiusLimit = Math.min(fit * 1.7, this.S * 34);
    c.lowerBetaLimit = 0.05; c.upperBetaLimit = 1.32;
    c.minZ = Math.max(0.01, this.S * 0.4);
  }

  private animateCamera(alpha: number, beta: number, radius: number, ms = 700, target = this.center): void {
    const c = this.camera, a0 = c.alpha, b0 = c.beta, r0 = c.radius, t0 = c.target.clone();
    let da = (alpha - a0) % (2 * Math.PI); if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const start = performance.now();
    this.camAnim = true;
    this.camAnimId = (this.camAnimId ?? 0) + 1;
    const id = this.camAnimId;
    const obs = this.scene.onBeforeRenderObservable.add(() => {
      if (id !== this.camAnimId) { this.scene.onBeforeRenderObservable.remove(obs); return; }
      // Wall-clock timing: the move takes the same time on a slow phone as on a desktop.
      const t = Math.min(1, (performance.now() - start) / ms);
      const e = easeInOut(t);
      // Target first, keeping alpha/beta/radius: without the last flag Babylon rebuilds the
      // angles from the camera's previous position and undoes the turn (the 3D board then
      // stayed on White's side after a switch while playing Black).
      c.setTarget(Vector3.Lerp(t0, target, e), false, true, true);
      c.alpha = a0 + da * e; c.beta = b0 + (beta - b0) * e; c.radius = r0 + (radius - r0) * e;
      if (t >= 1) { this.scene.onBeforeRenderObservable.remove(obs); this.camAnim = false; }
    });
  }

  setCameraView(v: CameraView, animate = true): void {
    const portrait = this.engine.getAspectRatio(this.camera) < 0.8;
    const beta = v === 'top' ? 0.06 : v === 'eye' ? 1.2 : portrait ? 0.72 : 0.9;
    const alpha = this.baseAlpha();
    const radius = v === 'eye' ? this.fitRadius(beta) * 0.8 : this.fitRadius(beta);
    if (!animate) { this.camera.setTarget(this.center.clone(), false, true, true); Object.assign(this.camera, { alpha, beta, radius }); this.requestRender(100); return; }
    this.animateCamera(alpha, beta, radius, 750);
  }

  setOrientation(side: 'w' | 'b', view: CameraView = 'three-quarter'): void {
    this.orientation = side;
    this.clock?.orient(this.clockFacing());
    this.aimRim();
    this.setCameraView(view);
  }

  /** The clock display turns toward the near player, angled toward the board centre. */
  private clockFacing(): Vector3 {
    const toPlayer = this.fwdForView().scale(-1);
    return toPlayer.scale(0.8).add(this.right.scale(-0.6)).normalize();
  }

  /** Slow move toward a square (checkmate: the fallen king). */
  focusSquare(sq: Sq): void {
    const p = this.squarePos(sq);
    const toCam = new Vector3(Math.cos(this.camera.alpha), 0, Math.sin(this.camera.alpha));
    void toCam;
    this.animateCamera(this.camera.alpha + 0.35, 1.08, Math.max(this.S * 9.5, this.camera.lowerRadiusLimit ?? 0), 2400, p);
  }

  // ---------------------------------------------------------------- quality

  setQuality(q: Quality, rebuild = true): void {
    this.quality = q;
    // Sharpness first: never drop below 1.5x on phones; effects go before resolution does.
    const dpr = devicePixelRatio || 1;
    const scale = q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.75) : Math.min(dpr, 1.5);
    this.engine.setHardwareScalingLevel(1 / scale);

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
    sg.darkness = 0.12;
    for (const p of this.all) for (const m of p.meshes) sg.addShadowCaster(m, false);
    this.shadows = sg;

    this.pipeline?.dispose();
    this.pipeline = undefined;
    if (q !== 'low') {
      const p = new DefaultRenderingPipeline('pp', true, this.scene, [this.camera]);
      p.samples = q === 'high' ? 4 : 1;
      p.fxaaEnabled = q !== 'high';
      p.bloomEnabled = q === 'high'; p.bloomThreshold = 0.9; p.bloomWeight = 0.15; p.bloomKernel = 48; p.bloomScale = 0.5;
      if (this.cinema) {
        try {
        // Restrained warm bloom: only lamp glass and filaments are bright enough to bleed.
        p.bloomEnabled = true;
        p.bloomThreshold = 0.86; p.bloomWeight = q === 'high' ? 0.32 : 0.24; p.bloomKernel = q === 'high' ? 64 : 40; p.bloomScale = 0.5;
        // A whisper of film grain hides banding in the dark room gradients.
        p.grainEnabled = true; p.grain.intensity = 2.2; p.grain.animated = false;
        // Phones: a light unsharp pass keeps the squares crisp at their lower internal resolution.
        p.sharpenEnabled = q === 'medium'; if (q === 'medium') { p.sharpen.edgeAmount = 0.22; p.sharpen.colorAmount = 1; }
        // High tier: a gentle lens. Deep focus keeps all 64 squares sharp; only the far room softens.
        if (q === 'high') {
          p.depthOfFieldEnabled = true;
          p.depthOfFieldBlurLevel = DepthOfFieldEffectBlurLevel.Low;
          p.depthOfField.focalLength = 50; p.depthOfField.fStop = 8;
          p.depthOfField.focusDistance = this.camera.radius * 1000;
        }
        } catch (e) { console.warn('[arab-chess] film effects off', e); }
      }
      p.imageProcessingEnabled = false; // keep scene-level tone mapping
      this.pipeline = p;
    }
    if (rebuild) {
      this.finishes?.refresh();
      this.setBoard(this.boardId, false);
      this.setVenue(this.venueId);
    }
    this.perf?.reset();
    this.requestRender(800);
  }

  // ---------------------------------------------------------------- moves

  private restYaw(code: PieceCode): Quaternion {
    // People never set a piece down perfectly square; knights get turned the most.
    const k = code[1] === 'n' ? 0.16 : code[1] === 'p' ? 0.0 : 0.06;
    return Quaternion.RotationAxis(Vector3.Up(), (Math.random() - 0.5) * 2 * k);
  }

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
      const dir = this.squarePos(m.to).subtract(p.node.position);
      const dist = dir.length() / this.S;
      p.rest = this.restYaw(p.code);
      // Longer moves take a little longer, as a hand would.
      const dur = 0.34 + Math.min(0.22, dist * 0.035);
      jobs.push(this.tweenTo(p.node, this.squarePos(m.to), dur, this.S * (knight ? 1.3 : 0.45 + Math.min(0.35, dist * 0.05)), 0, p.rest).then(() => {
        this.land(p, 'board', m.captureSquare ? 1.15 : 0.9, dir);
      }));
    }
    if (m.castle) {
      const rook = this.pieces.get(m.castle.rookFrom);
      if (rook) {
        this.pieces.delete(m.castle.rookFrom); this.pieces.set(m.castle.rookTo, rook);
        const dir = this.squarePos(m.castle.rookTo).subtract(rook.node.position);
        // King first, then the rook: the castling rhythm of a real hand.
        jobs.push(this.tweenTo(rook.node, this.squarePos(m.castle.rookTo), 0.42, this.S * 0.8, fromGesture ? 0.05 : 0.32).then(() => this.land(rook, 'board', 0.75, dir)));
      }
    }
    this.placeMarker(this.lastMoveMarks[0]!, m.from);
    this.placeMarker(this.lastMoveMarks[1]!, m.to);
    await Promise.all(jobs);
    if (m.promotion) this.promote(m.to, `${m.color}${m.promotion}` as PieceCode);
  }

  private promote(sq: Sq, code: PieceCode): void {
    const old = this.pieces.get(sq);
    if (!old || !this.templates.get(code)) return;
    const pn = this.clonePiece(code, sq);
    old.wobble = undefined;
    old.node.rotationQuaternion = Quaternion.Identity();
    old.node.position = this.graveyardPos(old.code[0] as 'w' | 'b', this.captured[old.code[0] as 'w' | 'b']++);
    this.pieces.set(sq, pn);
    this.land(pn, 'board', 1.1);
  }

  private graveyardPos(color: 'w' | 'b', i: number): Vector3 {
    // Captured pieces stand in neat rows beside the board, on the capturer's right.
    const side = color === 'b' ? 1 : -1;
    const half = this.board ? this.board.half / this.S : 4.6;
    const col = Math.floor(i / 8), row = i % 8;
    const base = this.center.add(this.right.scale(side * (half + 0.75 + col * 0.95) * this.S));
    const p = base.add(this.fwd.scale(side * -(3.5 - row) * this.S * 0.82));
    p.y = this.tableY;
    return p;
  }

  private toGraveyard(p: PieceNode): Promise<void> {
    const color = p.code[0] as 'w' | 'b';
    const dest = this.graveyardPos(color, this.captured[color]++);
    const dir = dest.subtract(p.node.position);
    p.rest = this.restYaw(p.code);
    return this.tweenTo(p.node, dest, 0.55, this.S * 1.1, 0.08, p.rest).then(() => this.land(p, 'table', 0.7, dir));
  }

  /** Re-seat captured pieces and the clock after the table height changed. */
  private layoutTable(animate: boolean): void {
    this.captured = { w: 0, b: 0 };
    const onBoard = new Set(this.pieces.values());
    for (const p of this.all) {
      if (onBoard.has(p) || !p.node.isEnabled()) continue;
      const color = p.code[0] as 'w' | 'b';
      const to = this.graveyardPos(color, this.captured[color]++);
      if (animate) void this.tweenTo(p.node, to, 0.4, 0); else p.node.position.copyFrom(to);
    }
  }

  /** A piece touched down: a small rock on its base, then sound. */
  private land(p: PieceNode, surface: 'board' | 'table', force: number, dir?: Vector3): void {
    const flat = dir ? new Vector3(dir.x, 0, dir.z) : Vector3.Zero();
    if (flat.lengthSquared() > 1e-8) {
      const axis = Vector3.Cross(Vector3.Up(), flat).normalize();
      p.baseY = p.node.position.y;
      // Heavy pieces barely rock; light ones settle with a tiny wobble.
      const heavy = { k: 0.55, q: 0.65, r: 0.7, b: 0.85, n: 0.85, p: 1 }[p.code[1] as 'k'] ?? 1;
      p.wobble = { axis, amp: Math.min(0.08, (0.02 + force * 0.028) * heavy), t: 0 };
    }
    this.onLand?.({ code: p.code, surface, force });
    this.requestRender(100);
  }

  /**
   * Lay the king down (checkmate or resignation) without ever touching another piece.
   *
   * The king rotates rigidly about a point on the rim of its base. For a candidate
   * direction d and tilt angle θ, its footprint on the board is a capsule from its base
   * centre along d, of length reach(θ) = ρ(1 - cos θ) + H sin θ (ρ: pivot offset, H: height),
   * and of the body's half-width. Every other piece standing on the board or the table
   * is a circle (its base). We test 24 directions, prefer the natural one (away from the
   * owner, slightly to the side), and take the first that lets the king lie fully down with
   * a safety margin while staying on the board. If the king is boxed in, we take the
   * direction allowing the largest tilt and stop there: a restrained lean inside its own
   * square. Because the fall is a rigid rotation about the pivot, every intermediate frame
   * lies inside the final footprint, so no frame of the animation intersects anything.
   */
  async toppleKing(color: 'w' | 'b'): Promise<void> {
    let king: PieceNode | undefined;
    for (const p of this.pieces.values()) if (p.code === `${color}k`) king = p;
    if (!king) return;
    king.wobble = undefined;
    const plan = this.planKingFall(king, color);
    const base = king.node.rotationQuaternion?.clone() ?? Quaternion.Identity();
    const from = king.node.position.clone();
    const pivot = from.add(plan.dir.scale(plan.rho));
    const axis = Vector3.Cross(Vector3.Up(), plan.dir).normalize();
    await new Promise<void>((done) => {
      this.tweens.push({
        node: king!.node, from, to: from, t: 0, dur: plan.full ? 0.75 : 0.5, arc: 0, ease: plan.full ? easeTopple : easeOut, done,
        pivot: { p: pivot, rel: from.subtract(pivot), axis, angle: plan.angle, base },
      });
      this.requestRender(900);
    });
    this.onLand?.({ code: king.code, surface: 'board', force: plan.full ? 1.4 : 0.6, topple: true });
  }

  /** Radial profile of a piece type: the widest radius in each of N height bands, from its real vertices. */
  private profiles = new Map<string, { h: number; r: number[] }>();
  private profileOf(p: PieceNode): { h: number; r: number[] } {
    const key = p.code;
    const hit = this.profiles.get(key);
    if (hit) return hit;
    const N = 16;
    const o = p.node.getAbsolutePosition().clone();
    const pts: number[] = [];
    let h = 0;
    for (const m of p.meshes) {
      const pos = m.getVerticesData?.('position');
      if (!pos) continue;
      const M = m.computeWorldMatrix(true);
      const v = new Vector3();
      for (let i = 0; i < pos.length; i += 3) {
        // World units, relative to the piece's origin on the board (it stands upright here).
        Vector3.TransformCoordinatesFromFloatsToRef(pos[i]!, pos[i + 1]!, pos[i + 2]!, M, v);
        v.subtractInPlace(o);
        pts.push(v.x, v.y, v.z);
        if (v.y > h) h = v.y;
      }
    }
    const meta = p.node.metadata as { pieceHeight?: number; radius?: number } | undefined;
    if (!pts.length || h <= 0) {
      const H = meta?.pieceHeight ?? this.S * 1.6, R = meta?.radius ?? this.S * 0.3;
      const prof = { h: H, r: Array.from({ length: N }, (_, i) => (i < 3 ? R : R * 0.7)) };
      this.profiles.set(key, prof);
      return prof;
    }
    const r = new Array<number>(N).fill(0);
    for (let i = 0; i < pts.length; i += 3) {
      const b = Math.min(N - 1, Math.max(0, Math.floor((pts[i + 1]! / h) * N)));
      r[b] = Math.max(r[b]!, Math.hypot(pts[i]!, pts[i + 2]!));
    }
    for (let i = 1; i < N; i++) if (r[i] === 0) r[i] = r[i - 1]!;
    const prof = { h, r };
    this.profiles.set(key, prof);
    return prof;
  }

  /**
   * Exposed for tests: where and how far the king of `color` would fall now.
   *
   * The king and every other piece are modelled by their real radial profiles (the widest
   * radius of each height band, measured from the meshes). The king tilts rigidly about the
   * point of its base rim in direction d; each band of its axis is then a disc at a known
   * horizontal offset and height. A tilt is safe when every band clears every other piece's
   * profile over the heights it spans, with a margin, and the crown stays over the board.
   * Pairs that already stand closer than the margin at rest (neighbours on adjacent squares)
   * must simply not get any closer. Clearance only shrinks as θ grows along one direction,
   * so bisection finds the largest safe tilt.
   */
  planKingFall(king: PieceNode, color: 'w' | 'b'): { dir: Vector3; angle: number; full: boolean; rho: number; clearance: number } {
    const kp = this.profileOf(king);
    const N = kp.r.length;
    const H = kp.h;
    const rho = kp.r[0]!; // pivot on the rim of the base
    const margin = this.S * 0.04;
    const c = king.node.position;
    const obstacles: { x: number; z: number; y: number; prof: { h: number; r: number[] } }[] = [];
    for (const p of this.all) {
      if (p === king || !p.node.isEnabled()) continue;
      const q = p.node.position;
      if (Math.hypot(q.x - c.x, q.z - c.z) > H + rho + this.S * 1.5) continue;
      obstacles.push({ x: q.x, z: q.z, y: q.y, prof: this.profileOf(p) });
    }
    const obstacleRadius = (o: (typeof obstacles)[number], y0: number, y1: number): number => {
      const lo = (y0 - o.y) / o.prof.h, hi = (y1 - o.y) / o.prof.h;
      if (hi < 0 || lo > 1) return -1;
      const M = o.prof.r.length;
      let r = 0;
      for (let b = Math.max(0, Math.floor(lo * M)); b <= Math.min(M - 1, Math.floor(hi * M)); b++) r = Math.max(r, o.prof.r[b]!);
      return r;
    };
    const boardHalf = this.board?.half ?? this.S * 4.6;
    // Per obstacle: the smallest gap at angle θ along d.
    const gaps = (d: Vector3, th: number): number[] => {
      const out = new Array<number>(obstacles.length).fill(Infinity);
      const sin = Math.sin(th), cos = Math.cos(th);
      for (let b = 0; b < N; b++) {
        const s = ((b + 0.5) / N) * H;
        const kr = kp.r[b]!;
        const t = rho - rho * cos + s * sin; // horizontal offset of the axis point along d
        const y = c.y + rho * sin + s * cos; // its height
        const halfBand = (H / N) * 0.5 * cos + kr * sin;
        const px = c.x + d.x * t, pz = c.z + d.z * t;
        for (let i = 0; i < obstacles.length; i++) {
          const o = obstacles[i]!;
          const or = obstacleRadius(o, y - halfBand, y + halfBand);
          if (or < 0) continue;
          const dx = o.x - px, dz = o.z - pz;
          const dist = Math.hypot(dx, dz) || 1e-9;
          // The tilted band is an ellipse: shortened by cos θ along d.
          const a = (dx * d.x + dz * d.z) / dist;
          const reachK = kr * Math.sqrt(a * a * cos * cos + (1 - a * a));
          out[i] = Math.min(out[i]!, dist - reachK - or);
        }
      }
      return out;
    };
    const rest = gaps(this.right, 0);
    const tip = (th: number) => rho - rho * Math.cos(th) + H * Math.sin(th);
    const clearance = (d: Vector3, th: number): number => {
      const g = gaps(d, th);
      let best = Infinity;
      for (let i = 0; i < g.length; i++) best = Math.min(best, g[i]! - Math.min(margin, rest[i]! - 1e-4));
      // Stay over the board: the crown must not hang past the board's edge.
      const L = tip(th) + kp.r[N - 1]!;
      const ex = c.x + d.x * L - this.center.x, ez = c.z + d.z * L - this.center.z;
      const lx = Math.abs(ex * this.right.x + ez * this.right.z), lz = Math.abs(ex * this.fwd.x + ez * this.fwd.z);
      return Math.min(best, boardHalf - Math.max(lx, lz));
    };
    const full = Math.PI / 2 - 0.12;
    const owner = color === 'w' ? this.fwd : this.fwd.scale(-1);
    const natural = owner.add(this.right.scale(0.35)).normalize();
    const dirs: Vector3[] = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      dirs.push(this.right.scale(Math.cos(a)).add(this.fwd.scale(Math.sin(a))).normalize());
    }
    dirs.sort((a, b) => Vector3.Dot(b, natural) - Vector3.Dot(a, natural));
    for (const d of dirs) {
      const cl = clearance(d, full);
      // Check the whole sweep: a mid-fall frame must be clear too.
      let ok = cl > 0;
      for (let k = 1; ok && k < 8; k++) ok = clearance(d, (full * k) / 8) > 0;
      if (ok) return { dir: d, angle: full, full: true, rho, clearance: cl };
    }
    // Boxed in: a restrained lean inside its own square, as far as is safe (at most ~22°).
    const cap = 0.38;
    let best = { dir: natural, angle: 0, full: false, rho, clearance: 0 };
    for (const d of dirs) {
      if (clearance(d, 0.01) <= 0) continue;
      let lo = 0, hi = cap;
      if (clearance(d, cap) > 0) lo = cap;
      else for (let k = 0; k < 16; k++) { const mid = (lo + hi) / 2; if (clearance(d, mid) > 0) lo = mid; else hi = mid; }
      // Prefer the natural direction unless another leans clearly further.
      if (lo > best.angle + 0.03) best = { dir: d, angle: lo, full: false, rho, clearance: clearance(d, lo) };
    }
    return best;
  }

  private applyPivot(tw: Tween, e: number): void {
    const pv = tw.pivot!;
    const q = Quaternion.RotationAxis(pv.axis, pv.angle * e);
    const rel = pv.rel.rotateByQuaternionToRef(q, new Vector3());
    tw.node.position.copyFrom(pv.p.add(rel));
    tw.node.rotationQuaternion = q.multiply(pv.base);
  }

  /**
   * Show any position: pieces glide to their squares, extra pieces go to the table,
   * missing ones come back from it (take-back, resume, cancelled promotion).
   */
  async setPosition(target: Map<Sq, PieceCode>, animate = true): Promise<void> {
    this.tweens = [];
    this.clearSelection();
    const next = new Map<Sq, PieceNode>();
    const used = new Set<PieceNode>();
    for (const [sq, code] of target) {
      const cur = this.pieces.get(sq);
      if (cur && cur.code === code) { next.set(sq, cur); used.add(cur); }
    }
    const onBoard = new Set(this.pieces.values());
    for (const [sq, code] of target) {
      if (next.has(sq)) continue;
      const want = this.squarePos(sq);
      const pool = this.all.filter((p) => p.code === code && !used.has(p) && p.node.isEnabled());
      pool.sort((a, b) => (Number(onBoard.has(b)) - Number(onBoard.has(a)))
        || (Number(!!a.promoted) - Number(!!b.promoted))
        || (Vector3.DistanceSquared(a.node.position, want) - Vector3.DistanceSquared(b.node.position, want)));
      const p = pool[0] ?? this.clonePiece(code, sq);
      next.set(sq, p); used.add(p);
    }
    this.captured = { w: 0, b: 0 };
    const moves: Promise<void>[] = [];
    const go = (p: PieceNode, to: Vector3) => {
      p.wobble = undefined;
      if (animate && Vector3.DistanceSquared(p.node.position, to) > 1e-8) moves.push(this.tweenTo(p.node, to, 0.45, this.S * 0.7, 0, p.rest));
      else { p.node.position.copyFrom(to); p.node.rotationQuaternion = p.rest.clone(); }
    };
    for (const p of [...this.all]) {
      if (used.has(p)) continue;
      if (p.promoted) { this.removePiece(p); continue; }
      p.node.setEnabled(true);
      const color = p.code[0] as 'w' | 'b';
      go(p, this.graveyardPos(color, this.captured[color]++));
    }
    for (const [sq, p] of next) { p.node.setEnabled(true); go(p, this.squarePos(sq)); }
    this.pieces = next;
    for (const m of this.lastMoveMarks) m.setEnabled(false);
    this.requestRender(600);
    await Promise.all(moves);
  }

  /** The current position for the venue's demo board. */
  notePosition(pieces: Map<string, string>): void {
    this.lastPosition = pieces;
    this.venue?.onPosition?.(pieces);
    this.requestRender(60);
  }

  /** Show the last move markers (after a take-back or resume). */
  markLastMove(from: Sq | null, to: Sq | null): void {
    this.placeMarker(this.lastMoveMarks[0]!, from);
    this.placeMarker(this.lastMoveMarks[1]!, to);
  }

  private clonePiece(code: PieceCode, sq: Sq): PieceNode {
    const tpl = this.templates.get(code)!;
    const clone = tpl.clone(`promo_${code}_${sq}_${this.all.length}`, null, false)!;
    clone.position = this.squarePos(sq);
    clone.rotationQuaternion = Quaternion.Identity();
    clone.setEnabled(true);
    const meshes = clone.getChildMeshes(false);
    const pn: PieceNode = { node: clone, code, home: sq, meshes, promoted: true, rest: Quaternion.Identity() };
    for (const mm of meshes) { this.meshToPiece.set(mm, pn); this.shadows.addShadowCaster(mm, false); mm.isPickable = true; this.rim.includedOnlyMeshes.push(mm); this.fill.includedOnlyMeshes.push(mm); }
    this.all.push(pn);
    return pn;
  }

  private removePiece(p: PieceNode): void {
    for (const m of p.meshes) { this.meshToPiece.delete(m); this.shadows.removeShadowCaster(m, false); }
    p.node.dispose();
    this.all.splice(this.all.indexOf(p), 1);
  }

  private tweenTo(node: TransformNode, to: Vector3, dur: number, arc: number, delay = 0, rest?: Quaternion): Promise<void> {
    return new Promise((done) => {
      const start = () => { this.tweens.push({ node, from: node.position.clone(), to, t: 0, dur, arc, ease: easeInOut, done, rest }); this.requestRender(50); };
      if (delay > 0) setTimeout(start, delay * 1000); else start();
    });
  }

  /** Put every piece back on its home square (new game). */
  reset(): void {
    this.tweens = [];
    this.pieces.clear();
    this.captured = { w: 0, b: 0 };
    for (const p of [...this.all]) {
      if (p.promoted) { this.removePiece(p); continue; }
      p.wobble = undefined;
      p.rest = Quaternion.Identity();
      p.node.setEnabled(true);
      p.node.position = this.squarePos(p.home);
      p.node.rotationQuaternion = Quaternion.Identity();
      this.pieces.set(p.home, p);
    }
    for (const m of this.lastMoveMarks) m.setEnabled(false);
    this.clearSelection();
    this.setCheck(null);
    this.clock?.level();
    this.requestRender(300);
  }

  setCheck(kingSq: Sq | null): void { this.placeMarker(this.checkRing, kingSq, 0.002); }

  // ---------------------------------------------------------------- gestures

  bindGestures(h: GestureHandlers): void { this.handlers = h; }

  private pick(x: number, y: number): { piece?: PieceNode; sq: Sq | null; point?: Vector3; clock?: boolean } {
    const hit = this.scene.pick(x, y, (m) => this.meshToPiece.has(m) || !!m.metadata?.board || !!m.metadata?.table || !!m.metadata?.clock);
    if (hit?.pickedMesh?.metadata?.clock) return { sq: null, clock: true };
    const piece = hit?.pickedMesh ? this.meshToPiece.get(hit.pickedMesh) : undefined;
    if (piece) { const sq = this.sqOf(piece); if (sq) return { piece, sq }; }
    const point = this.boardPoint(x, y);
    return { sq: point ? this.squareAt(point) : null, point: point ?? undefined };
  }

  private sqOf(p: PieceNode): Sq | null {
    for (const [sq, q] of this.pieces) if (q === p) return sq;
    return null;
  }

  private boardPoint(x: number, y: number): Vector3 | null {
    const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), this.camera);
    const plane = Plane.FromPositionAndNormal(new Vector3(0, this.topY, 0), Vector3.Up());
    const d = ray.intersectsPlane(plane);
    return d == null ? null : ray.origin.add(ray.direction.scale(d));
  }

  /** Screen point (CSS pixels, canvas-relative, as the scene's pointer) of a world point. */
  private toScreen(w: Vector3): { x: number; y: number } {
    const eng = this.engine;
    const rw = eng.getRenderWidth(), rh = eng.getRenderHeight();
    const s = Vector3.Project(w, Matrix.Identity(), this.scene.getTransformMatrix(), this.camera.viewport.toGlobal(rw, rh));
    const cv = eng.getRenderingCanvas()!;
    return { x: s.x * cv.clientWidth / rw, y: s.y * cv.clientHeight / rh };
  }

  /**
   * Which of the player's pieces a press means: the piece touched if it may move, else the
   * piece on the square under the finger, else (touch only) the nearest movable piece whose
   * on-screen silhouette is within a fingertip of the press.
   */
  private grabCandidate(x: number, y: number, hit: { piece?: PieceNode; sq: Sq | null }, boardSq: Sq | null, touch: boolean): { piece: PieceNode; sq: Sq } | null {
    const h = this.handlers!;
    const may = (sq: Sq | null) => !!sq && !!this.pieces.get(sq) && h.targets(sq).length > 0;
    if (hit.piece && hit.sq && may(hit.sq)) return { piece: hit.piece, sq: hit.sq };
    // Every piece along the ray, nearest first: a pawn half hidden behind its own queen still counts.
    const all = this.scene.multiPick?.(x, y, (m) => this.meshToPiece.has(m)) ?? [];
    all.sort((a, b) => a.distance - b.distance);
    for (const pk of all) {
      const pc = pk.pickedMesh ? this.meshToPiece.get(pk.pickedMesh) : undefined;
      const sq = pc ? this.sqOf(pc) : null;
      if (pc && sq && may(sq)) return { piece: pc, sq };
    }
    if (may(boardSq)) return { piece: this.pieces.get(boardSq!)!, sq: boardSq! };
    if (hit.piece && hit.sq) return { piece: hit.piece, sq: hit.sq };
    if (!touch) return null;
    let best: { piece: PieceNode; sq: Sq } | null = null, bestD = 22;
    for (const [sq, p] of this.pieces) {
      if (!may(sq)) continue;
      const H = (p.node.metadata as { pieceHeight?: number } | undefined)?.pieceHeight ?? this.S;
      const a = this.toScreen(p.node.position), b = this.toScreen(p.node.position.add(new Vector3(0, H, 0)));
      const vx = b.x - a.x, vy = b.y - a.y, L = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / L));
      const d = Math.hypot(x - a.x - vx * t, y - a.y - vy * t);
      if (d < bestD) { bestD = d; best = { piece: p, sq }; }
    }
    return best;
  }

  private onPointer(pi: PointerInfo): void {
    const h = this.handlers;
    if (!h || this.showcase) return;
    const e = pi.event as PointerEvent;
    const x = this.scene.pointerX, y = this.scene.pointerY;

    if (pi.type === PointerEventTypes.POINTERDOWN) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const hit = this.pick(x, y);
      if (hit.clock) { h.onClockTap?.(); return; }
      // A tall piece in front can cover the square the player means: try the piece touched,
      // then the board square under the finger.
      const boardPt = this.boardPoint(x, y);
      const boardSq = boardPt ? this.squareAt(boardPt) : null;
      const targetSq = this.selected
        ? [hit.sq, boardSq].find((q) => q && q !== this.selected!.from && this.selected!.targets.includes(q)) ?? null
        : null;
      if (this.selected && targetSq) {
        const { from, p } = this.selected; const to = targetSq;
        this.clearSelection();
        this.lastGestureWasDrag = false;
        p.node.rotationQuaternion = p.rest.clone();
        h.onMove(from, to);
        return;
      }
      const grab = this.grabCandidate(x, y, hit, boardSq, e.pointerType === 'touch');
      if (grab) { hit.piece = grab.piece; hit.sq = grab.sq; }
      if (grab && hit.piece && hit.sq && h.canPick(hit.sq) && !this.isAnimating(hit.piece)) {
        const targets = h.targets(hit.sq);
        this.camera.detachControl();
        if (hit.piece.wobble) { hit.piece.wobble = undefined; hit.piece.node.position.y = this.topY; }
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
      if (!d.moved) { d.p.node.rotationQuaternion = d.p.rest.clone(); return; }
      const pt = this.boardPoint(x, y);
      const to = pt ? this.squareAt(pt) : null;
      const speed = d.vel.length() / this.S;
      const vel = d.vel.clone();
      if (to && to !== d.from && d.targets.includes(to)) {
        this.clearSelection();
        d.p.rest = this.restYaw(d.p.code);
        this.settle(d.p, to).then(() => { this.land(d.p, 'board', Math.min(1.6, 0.6 + speed * 0.04), vel); h.onDrop?.(speed); });
        this.lastGestureWasDrag = true;
        h.onMove(d.from, to);
      } else {
        this.settle(d.p, d.from).then(() => { this.land(d.p, 'board', Math.min(1.2, 0.5 + speed * 0.02), vel); h.onDrop?.(speed * 0.5); });
        if (to !== d.from) this.clearSelection();
      }
    }
  }

  private fwdForView(): Vector3 { return this.orientation === 'w' ? this.fwd : this.fwd.scale(-1); }

  private settle(p: PieceNode, sq: Sq): Promise<void> {
    return new Promise((done) => {
      this.tweens.push({ node: p.node, from: p.node.position.clone(), to: this.squarePos(sq), t: 0, dur: 0.16, arc: 0, ease: easeOut, done, rest: p.rest });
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
    this.requestRender(60);
  }

  // ---------------------------------------------------------------- frame

  private tick(): void {
    const now = performance.now();
    // Own clock: after an idle pause the first frame must not jump.
    // After an idle pause (no frames requested) restart at one frame; on a slow device clamp, but keep real time.
    let dt = this.lastTick ? (now - this.lastTick) / 1000 : 1 / 60;
    if (dt > 0.25) dt = 1 / 60; else if (dt > 0.1) dt = 0.1;
    this.lastTick = now;
    if (this.showcase) this.camera.alpha += dt * 0.06;
    if (this.clock?.tick(dt)) this.requestRender(30);
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i]!;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const e = tw.ease(tw.t);
      if (tw.pivot) { this.applyPivot(tw, e); if (tw.t >= 1) { this.tweens.splice(i, 1); tw.done(); } continue; }
      const p = Vector3.Lerp(tw.from, tw.to, e);
      p.y += Math.sin(Math.PI * Math.min(1, tw.t)) * tw.arc;
      tw.node.position.copyFrom(p);
      if (tw.rot) Quaternion.SlerpToRef(tw.rot.from, tw.rot.to, Math.min(1, e), tw.node.rotationQuaternion!);
      else if (tw.node.rotationQuaternion) Quaternion.SlerpToRef(tw.node.rotationQuaternion, tw.rest ?? Quaternion.Identity(), tw.t >= 1 ? 1 : 1 - Math.exp(-dt * 18), tw.node.rotationQuaternion);
      if (tw.t >= 1) { this.tweens.splice(i, 1); tw.done(); }
    }
    // Landing rock: a damped tilt pivoting on the base edge, so the piece never sinks into the board.
    for (const p of this.all) {
      const w = p.wobble;
      if (!w || this.drag?.p === p || this.isAnimating(p)) continue;
      w.t += dt;
      const ang = w.amp * Math.exp(-w.t * 9) * Math.sin(w.t * 34);
      if (w.t > 0.6) {
        p.wobble = undefined;
        p.node.rotationQuaternion = p.rest.clone();
        if (p.baseY != null) p.node.position.y = p.baseY;
        continue;
      }
      p.node.rotationQuaternion = Quaternion.RotationAxis(w.axis, ang).multiply(p.rest);
      if (p.baseY != null) p.node.position.y = p.baseY + Math.abs(Math.sin(ang)) * this.S * 0.36;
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
      const angle = Math.min(0.32, speed / this.S * 0.045);
      const q = speed > 1e-4 ? Quaternion.RotationAxis(Vector3.Cross(flat, Vector3.Up()).normalize(), angle) : Quaternion.Identity();
      Quaternion.SlerpToRef(n.rotationQuaternion!, q.multiply(d.p.rest), 1 - Math.exp(-dt * 14), n.rotationQuaternion!);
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
  stats() { return { ...this.perf.sample(), backend: this.backend, quality: this.quality, idle: this.isIdle, pieceTris: this.triangles() }; }

  /** Force one full frame now (screenshots, tests). */
  renderNow(): void { this.scene.render(); }
}

/** Replace a canvas with an untouched copy (a canvas keeps the first context type it handed out). */
function freshCanvas(old: HTMLCanvasElement): HTMLCanvasElement {
  const c = old.cloneNode(false) as HTMLCanvasElement;
  old.replaceWith(c);
  return c;
}
