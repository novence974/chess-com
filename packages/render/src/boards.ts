/**
 * Procedural chessboards. Every board is drawn on one canvas (squares, stringing,
 * frame and coordinates) and laid on a two-mesh body: a textured top and a frame block.
 * About 40 triangles per board, one texture, one draw call for the top.
 */
import type { Scene } from '@babylonjs/core/scene.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { canvasTexture, drawWood, drawMarble, reliefMaps, WOODS, MARBLES, type WoodTone, type MarbleTone, type Ctx, rng, mix } from './textures.js';
import type { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';

type Surface = { kind: 'wood'; tone: WoodTone } | { kind: 'marble'; tone: MarbleTone } | { kind: 'flat'; color: string; grain?: number };

export type SurfaceSound = 'wood' | 'stone' | 'vinyl';

export interface BoardTheme {
  id: string;
  name: string;
  description: string;
  light: Surface;
  dark: Surface;
  frame: Surface;
  /** Thin inlay line between squares and frame. */
  stringing?: string;
  coords: string;
  roughness: number;
  clearCoat?: number;
  /** Frame width in squares. */
  frameWidth: number;
  thickness: number;
  sound: SurfaceSound;
  /** Swatch colours for the gallery. */
  swatch: [string, string, string];
}

export const BOARDS: readonly BoardTheme[] = [
  {
    id: 'walnut', name: 'الجوز والقيقب', description: 'رقعة البطولات الخشبية الكلاسيكية، مطلية بلمعة هادئة',
    light: { kind: 'wood', tone: WOODS.maple }, dark: { kind: 'wood', tone: WOODS.walnut }, frame: { kind: 'wood', tone: WOODS.walnut },
    stringing: '#e7cf9f', coords: '#e9d5ab', roughness: 0.34, clearCoat: 0.5, frameWidth: 0.62, thickness: 0.36, sound: 'wood',
    swatch: ['#e2c596', '#5a3820', '#2e1a0d'],
  },
  {
    id: 'ebony', name: 'الأبنوس والبقس', description: 'خشب أبنوس داكن وبقس عاجي بإطار من خشب الورد، تباين حاد للعين',
    light: { kind: 'wood', tone: WOODS.boxwood }, dark: { kind: 'wood', tone: WOODS.ebony }, frame: { kind: 'wood', tone: WOODS.rosewood },
    stringing: '#c9a24a', coords: '#e8c98a', roughness: 0.28, clearCoat: 0.7, frameWidth: 0.7, thickness: 0.4, sound: 'wood',
    swatch: ['#e8cf98', '#1d1512', '#6a2c1c'],
  },
  {
    id: 'marble', name: 'رخام كرارا والأخضر', description: 'رخام إيطالي مصقول ثقيل، صوت حجري رنان',
    light: { kind: 'marble', tone: MARBLES.carrara }, dark: { kind: 'marble', tone: MARBLES.verde }, frame: { kind: 'marble', tone: MARBLES.nero },
    stringing: '#b8933f', coords: '#d9c48e', roughness: 0.14, frameWidth: 0.6, thickness: 0.42, sound: 'stone',
    swatch: ['#ece9e4', '#1d3a2e', '#17171a'],
  },
  {
    id: 'rosewood', name: 'خشب الورد', description: 'رقعة عتيقة دافئة بلون العسل والورد، مريحة للجلسات الطويلة',
    light: { kind: 'wood', tone: { ...WOODS.maple, base: '#d8b27c', light: '#e8c897' } }, dark: { kind: 'wood', tone: WOODS.rosewood },
    frame: { kind: 'wood', tone: WOODS.mahogany }, stringing: '#2a140a', coords: '#ead0a6', roughness: 0.4, clearCoat: 0.35,
    frameWidth: 0.55, thickness: 0.34, sound: 'wood', swatch: ['#d8b27c', '#6a2c1c', '#7a3a22'],
  },
  {
    id: 'tournament', name: 'رقعة البطولة', description: 'رقعة الفينيل الخضراء المعتمدة في البطولات، مطفأة بلا لمعان',
    light: { kind: 'flat', color: '#ecebd0', grain: 0.04 }, dark: { kind: 'flat', color: '#5f8a4e', grain: 0.05 }, frame: { kind: 'flat', color: '#f1f0dc', grain: 0.03 },
    coords: '#3d5a32', roughness: 0.78, frameWidth: 0.45, thickness: 0.05, sound: 'vinyl',
    swatch: ['#ecebd0', '#5f8a4e', '#f1f0dc'],
  },
];

export function boardById(id: string): BoardTheme { return BOARDS.find((b) => b.id === id) ?? BOARDS[0]!; }

export interface BoardFrame { center: Vector3; right: Vector3; fwd: Vector3; S: number; topY: number }

export interface BuiltBoard {
  root: TransformNode;
  top: Mesh;
  body: Mesh;
  /** World Y of the board's underside (the table surface). */
  bottomY: number;
  /** Half-size of the whole board including frame, world units. */
  half: number;
  dispose(): void;
}

function fillSurface(ctx: Ctx, x: number, y: number, w: number, h: number, s: Surface, seed: number, marbleTile?: HTMLCanvasElement | OffscreenCanvas) {
  if (s.kind === 'wood') { drawWood(ctx, x, y, w, h, s.tone, seed, w / 110); return; }
  if (s.kind === 'marble' && marbleTile) {
    const r = rng(seed);
    const tw = marbleTile.width, th = marbleTile.height;
    const sx = r() * Math.max(0, tw - w), sy = r() * Math.max(0, th - h);
    ctx.drawImage(marbleTile as CanvasImageSource, sx, sy, Math.min(w, tw), Math.min(h, th), x, y, w, h);
    return;
  }
  if (s.kind === 'flat') {
    ctx.fillStyle = s.color; ctx.fillRect(x, y, w, h);
    const r = rng(seed);
    for (let i = 0; i < w * h * 0.02; i++) {
      ctx.fillStyle = r() < 0.5 ? `rgba(255,255,255,${(s.grain ?? 0.04) * r()})` : `rgba(0,0,0,${(s.grain ?? 0.04) * r()})`;
      ctx.fillRect(x + r() * w, y + r() * h, 1.5, 1.5);
    }
  }
}

function marbleTile(tone: MarbleTone, seed: number, size: number): OffscreenCanvas | HTMLCanvasElement {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = c.getContext('2d') as unknown as Ctx;
  drawMarble(ctx, 0, 0, size, size, tone, seed);
  return c;
}

export function buildBoard(scene: Scene, theme: BoardTheme, f: BoardFrame, texSize: number, clearCoat: boolean, reliefSize = 512, bevelled = true): BuiltBoard {
  const fw = theme.frameWidth;
  const total = 8 + fw * 2; // in squares
  const W = total * f.S;
  const px = texSize / total; // pixels per square
  const tiles = new Map<Surface, OffscreenCanvas | HTMLCanvasElement>();
  for (const s of [theme.light, theme.dark, theme.frame]) {
    if (s.kind === 'marble' && !tiles.has(s)) tiles.set(s, marbleTile(s.tone, s === theme.light ? 11 : s === theme.dark ? 23 : 37, Math.min(512, Math.ceil(px * 2.2))));
  }
  const tex = canvasTexture(scene, texSize, texSize, (ctx) => {
    const fpx = fw * px;
    // Frame: four mitred planks with grain running along each side.
    fillSurface(ctx, 0, 0, texSize, texSize, theme.frame, 101, tiles.get(theme.frame));
    if (theme.frame.kind === 'wood') {
      ctx.save(); ctx.translate(0, texSize); ctx.rotate(-Math.PI / 2);
      drawWood(ctx, 0, 0, texSize, fpx, theme.frame.tone, 202, texSize / 900);
      drawWood(ctx, 0, texSize - fpx, texSize, fpx, theme.frame.tone, 303, texSize / 900);
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = Math.max(1, px * 0.01);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(fpx, fpx); ctx.moveTo(texSize, 0); ctx.lineTo(texSize - fpx, fpx);
      ctx.moveTo(0, texSize); ctx.lineTo(fpx, texSize - fpx); ctx.moveTo(texSize, texSize); ctx.lineTo(texSize - fpx, texSize - fpx);
      ctx.stroke();
    }
    // Squares: canvas x = file a..h, canvas y top = rank 8.
    for (let rank = 0; rank < 8; rank++) for (let file = 0; file < 8; file++) {
      const light = (file + rank) % 2 === 1;
      const x = fpx + file * px, y = fpx + (7 - rank) * px;
      fillSurface(ctx, x, y, px, px, light ? theme.light : theme.dark, 1000 + rank * 8 + file, tiles.get(light ? theme.light : theme.dark));
    }
    // Hairline joints between squares (real inlay has them).
    ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = Math.max(1, px * 0.008);
    for (let i = 1; i < 8; i++) {
      ctx.beginPath(); ctx.moveTo(fpx + i * px, fpx); ctx.lineTo(fpx + i * px, texSize - fpx); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(fpx, fpx + i * px); ctx.lineTo(texSize - fpx, fpx + i * px); ctx.stroke();
    }
    if (theme.stringing) {
      ctx.strokeStyle = theme.stringing; ctx.lineWidth = Math.max(2, px * 0.045);
      const o = ctx.lineWidth / 2;
      ctx.strokeRect(fpx - o, fpx - o, 8 * px + o * 2, 8 * px + o * 2);
      ctx.strokeStyle = mix('#000000', theme.stringing, 0.6); ctx.lineWidth = Math.max(1, px * 0.012);
      ctx.strokeRect(fpx * 0.35, fpx * 0.35, texSize - fpx * 0.7, texSize - fpx * 0.7);
    }
    // Coordinates, readable from both sides like a real tournament board.
    ctx.fillStyle = theme.coords;
    ctx.globalAlpha = 0.85;
    ctx.font = `600 ${Math.round(px * 0.26)}px "IBM Plex Sans", "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const files = 'abcdefgh';
    for (let i = 0; i < 8; i++) {
      const cx = fpx + (i + 0.5) * px, cy = fpx + (7 - i + 0.5) * px;
      ctx.fillText(files[i]!, cx, texSize - fpx / 2);
      ctx.fillText(String(i + 1), fpx / 2, cy);
      ctx.save(); ctx.translate(cx, fpx / 2); ctx.rotate(Math.PI); ctx.fillText(files[i]!, 0, 0); ctx.restore();
      ctx.save(); ctx.translate(texSize - fpx / 2, cy); ctx.rotate(Math.PI); ctx.fillText(String(i + 1), 0, 0); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }, { name: `board_${theme.id}` });
  // Canvas top is the far (black) side: flip v so ranks and coordinates read from White's chair.
  tex.vScale = -1;

  const root = new TransformNode(`board_${theme.id}`, scene);
  root.position = new Vector3(f.center.x, 0, f.center.z);
  root.rotation.y = Math.atan2(f.fwd.x, f.fwd.z);

  const top = CreateGround(`boardTop_${theme.id}`, { width: W, height: W }, scene);
  top.parent = root; top.position.y = f.topY;
  const mat = new PBRMaterial(`boardMat_${theme.id}`, scene);
  mat.albedoTexture = tex; mat.metallic = 0; mat.roughness = theme.roughness;
  mat.environmentIntensity = 0.85;
  // Relief under the finish: grain and inlay joints catch the light; dark grain is a touch rougher.
  let relief: DynamicTexture[] = [];
  if (reliefSize > 0 && theme.frame.kind !== 'flat') {
    const stone = theme.light.kind === 'marble';
    try {
      const [nm, mr] = reliefMaps(scene, tex, reliefSize, { strength: stone ? 0.9 : 1.6, roughness: theme.roughness, roughVar: stone ? 0.06 : 0.14, name: `board_${theme.id}` });
      nm.vScale = -1; mr.vScale = -1;
      mat.bumpTexture = nm; nm.level = stone ? 0.35 : 0.55;
      mat.metallicTexture = mr; mat.useRoughnessFromMetallicTextureGreen = true; mat.useMetallnessFromMetallicTextureBlue = true;
      mat.metallic = 1; mat.roughness = 1;
      relief = [nm, mr];
    } catch (e) { console.warn('[arab-chess] board relief off', e); }
  }
  // Satin varnish (wood) or polish (marble): a smooth clear layer over the textured surface.
  const cc = theme.clearCoat ?? (theme.light.kind === 'marble' ? 0.6 : 0);
  if (clearCoat && cc) { mat.clearCoat.isEnabled = true; mat.clearCoat.intensity = cc; mat.clearCoat.roughness = theme.light.kind === 'marble' ? 0.06 : 0.14; }
  top.material = mat;
  top.receiveShadows = true;
  top.metadata = { board: true };

  const T = theme.thickness * f.S;
  // A chamfered edge: the top stops short of the body, a 45° strip joins them and catches a
  // thin line of light, as on a turned and varnished tournament board.
  const bev = bevelled ? f.S * 0.085 : 0;
  const body = CreateBox(`boardBody_${theme.id}`, { width: W + bev * 2, depth: W + bev * 2, height: T - bev }, scene);
  body.parent = root; body.position.y = f.topY - bev - (T - bev) / 2 - 0.0004;
  const bm = new PBRMaterial(`boardBodyMat_${theme.id}`, scene);
  const edge = theme.frame.kind === 'wood' ? theme.frame.tone.dark : theme.frame.kind === 'marble' ? theme.frame.tone.base : theme.frame.color;
  bm.albedoColor = Color3.FromHexString(edge).toLinearSpace();
  bm.metallic = 0; bm.roughness = theme.roughness + 0.1; bm.environmentIntensity = 0.6;
  body.material = bm;
  body.isPickable = false;
  body.receiveShadows = true;
  if (clearCoat && cc) { bm.clearCoat.isEnabled = true; bm.clearCoat.intensity = cc * 0.8; bm.clearCoat.roughness = 0.16; }
  // The chamfer shows end grain cut at an angle: a lighter tone than the dark side faces.
  const bevMat = new PBRMaterial(`boardBevelMat_${theme.id}`, scene);
  const bevC = theme.frame.kind === 'wood' ? theme.frame.tone.base : theme.frame.kind === 'marble' ? theme.frame.tone.base : theme.frame.color;
  bevMat.albedoColor = Color3.FromHexString(bevC).toLinearSpace().scale(1.15);
  bevMat.metallic = 0; bevMat.roughness = Math.max(0.12, theme.roughness - 0.08); bevMat.environmentIntensity = 0.9;
  if (clearCoat && cc) { bevMat.clearCoat.isEnabled = true; bevMat.clearCoat.intensity = cc; bevMat.clearCoat.roughness = 0.1; }
  const strips: Mesh[] = [];
  if (bevelled) {
  const len = W + bev * 2, wid = bev * Math.SQRT2;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const st = CreateBox(`boardBevel_${theme.id}_${i}`, { width: len, height: 0.0006, depth: wid }, scene);
    st.parent = root;
    // Midpoint of the chamfer, then tilt it 45° outward-down about its long axis.
    const r = W / 2 + bev / 2;
    st.position.set(Math.sin(a) * r, f.topY - bev / 2 - 0.0003, Math.cos(a) * r);
    st.rotation.y = a; st.rotation.x = Math.PI / 4;
    st.material = bevMat; st.isPickable = false; st.receiveShadows = true;
    strips.push(st);
  }
  }
  root.computeWorldMatrix(true);
  for (const m of [top, body, ...strips]) { m.computeWorldMatrix(true); m.freezeWorldMatrix(); }

  return {
    root, top, body, bottomY: f.topY - T - 0.0004, half: W / 2 + bev,
    dispose() { tex.dispose(); for (const r of relief) r.dispose(); mat.dispose(); bm.dispose(); bevMat.dispose(); top.dispose(); body.dispose(); for (const st of strips) st.dispose(); root.dispose(); },
  };
}
