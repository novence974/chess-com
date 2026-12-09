/**
 * Procedural textures, drawn once on a canvas at load time: no downloads.
 * Wood, marble, felt, parquet, carpet, girih star patterns, book spines.
 * Every generator is seeded so every client draws the same world.
 */
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import type { Scene } from '@babylonjs/core/scene.js';

export type Ctx = CanvasRenderingContext2D;

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let texId = 0;
export function canvasTexture(scene: Scene, w: number, h: number, draw: (ctx: Ctx, w: number, h: number) => void, opts: { mips?: boolean; wrap?: boolean; name?: string } = {}): DynamicTexture {
  const tex = new DynamicTexture(opts.name ?? `proc${texId++}`, { width: w, height: h }, scene, opts.mips ?? true);
  const ctx = tex.getContext() as unknown as Ctx;
  draw(ctx, w, h);
  tex.update(false);
  tex.wrapU = tex.wrapV = opts.wrap === false ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

// ------------------------------------------------------------------ noise

/** Smooth value noise on a periodic lattice, for marble and stone. */
export function valueNoise(seed: number, period = 64) {
  const r = rng(seed);
  const g = new Float32Array(period * period).map(() => r());
  const at = (x: number, y: number) => g[(((y % period) + period) % period) * period + (((x % period) + period) % period)]!;
  const sm = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
}

export function fbm(n: (x: number, y: number) => number, x: number, y: number, oct = 5): number {
  let s = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += amp * n(x * f, y * f); f *= 2; amp *= 0.5; }
  return s;
}

const hex = (c: string): readonly [number, number, number] => {
  if (c.startsWith('rgb')) { const n = c.match(/[\d.]+/g)!.map(Number); return [n[0]!, n[1]!, n[2]!]; }
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
};
export function mix(a: string, b: string, t: number): string {
  const A = hex(a), B = hex(b);
  return `rgb(${Math.round(A[0] + (B[0] - A[0]) * t)},${Math.round(A[1] + (B[1] - A[1]) * t)},${Math.round(A[2] + (B[2] - A[2]) * t)})`;
}

// ------------------------------------------------------------------ wood

export interface WoodTone { base: string; dark: string; light: string; figure?: number; pores?: number }

export const WOODS = {
  walnut: { base: '#5a3820', dark: '#2e1a0d', light: '#7a5131', figure: 1, pores: 1 },
  maple: { base: '#e2c596', dark: '#b8935e', light: '#f2dcb2', figure: 0.6, pores: 0.3 },
  boxwood: { base: '#e8cf98', dark: '#c4a165', light: '#f6e4b8', figure: 0.4, pores: 0.2 },
  ebony: { base: '#1d1512', dark: '#0b0806', light: '#352820', figure: 0.7, pores: 0.4 },
  rosewood: { base: '#6a2c1c', dark: '#34120a', light: '#8c4630', figure: 1.2, pores: 0.8 },
  oak: { base: '#a77d4c', dark: '#6e4c27', light: '#c49b66', figure: 0.9, pores: 1.2 },
  mahogany: { base: '#7a3a22', dark: '#45190c', light: '#9a5537', figure: 0.8, pores: 0.6 },
} satisfies Record<string, WoodTone>;

/** Long-grain wood into a rectangle of the canvas. Grain runs along x. */
export function drawWood(ctx: Ctx, x: number, y: number, w: number, h: number, tone: WoodTone, seed: number, scale = 1): void {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, tone.base); g.addColorStop(0.5, mix(tone.base, tone.light, 0.25)); g.addColorStop(1, tone.base);
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  const lines = Math.round((h / scale) * 0.9 * (tone.figure ?? 1)) + 8;
  for (let i = 0; i < lines; i++) {
    const y0 = y + r() * h;
    const amp = (1 + r() * 6) * scale, freq = (0.004 + r() * 0.02) / scale, ph = r() * 6.28;
    const dark = r() < 0.6;
    ctx.strokeStyle = dark ? tone.dark : tone.light;
    ctx.globalAlpha = (dark ? 0.08 : 0.06) + r() * 0.16;
    ctx.lineWidth = (0.5 + r() * 2.2) * scale;
    ctx.beginPath();
    for (let xx = x - 4; xx <= x + w + 8; xx += 6 * scale) {
      const yy = y0 + Math.sin(xx * freq + ph) * amp + Math.sin(xx * freq * 2.7 + ph * 1.3) * amp * 0.3;
      if (xx === x - 4) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
  }
  // Pores: short dark dashes along the grain.
  const pores = Math.round(w * h * 0.0016 * (tone.pores ?? 1) / (scale * scale));
  ctx.fillStyle = tone.dark;
  for (let i = 0; i < pores; i++) {
    ctx.globalAlpha = 0.12 + r() * 0.2;
    ctx.fillRect(x + r() * w, y + r() * h, (2 + r() * 6) * scale, 0.7 * scale);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// ------------------------------------------------------------------ marble

export interface MarbleTone { base: string; vein: string; vein2: string; cloud?: string }
export const MARBLES = {
  carrara: { base: '#ece9e4', vein: '#8d8f95', vein2: '#b9bcc2', cloud: '#dcd8d1' },
  nero: { base: '#17171a', vein: '#d8d4cc', vein2: '#5a5752', cloud: '#232326' },
  verde: { base: '#1d3a2e', vein: '#c8d8c4', vein2: '#3f6b55', cloud: '#26473a' },
  travertine: { base: '#d9c6a3', vein: '#a88d62', vein2: '#c4ac80', cloud: '#e6d6b7' },
  rosso: { base: '#6e2a22', vein: '#e0c6b4', vein2: '#8f4436', cloud: '#7d342a' },
} satisfies Record<string, MarbleTone>;

/** Veined marble into a rectangle. Pixel-level, so keep rectangles modest (≤ 512²). */
export function drawMarble(ctx: Ctx, x: number, y: number, w: number, h: number, tone: MarbleTone, seed: number): void {
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
  const img = ctx.createImageData(W, H);
  const n = valueNoise(seed, 64), n2 = valueNoise(seed + 17, 64);
  const B = hex(tone.base), V = hex(tone.vein), V2 = hex(tone.vein2), C = hex(tone.cloud ?? tone.base);
  const r = rng(seed);
  const ang = r() * Math.PI, ca = Math.cos(ang), sa = Math.sin(ang);
  const s = 1 / 64;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (x + i) * s, v = (y + j) * s;
    const turb = fbm(n, u, v, 5);
    const along = (u * ca + v * sa) * 3.2 + turb * 6;
    const vein = Math.pow(1 - Math.abs(Math.sin(along)), 10);
    const vein2 = Math.pow(1 - Math.abs(Math.sin(along * 1.7 + 2)), 14) * 0.6;
    const cloud = fbm(n2, u * 0.6, v * 0.6, 4);
    const k = (j * W + i) * 4;
    for (let c = 0; c < 3; c++) {
      let col = B[c]! + (C[c]! - B[c]!) * cloud;
      col += (V2[c]! - col) * vein2;
      col += (V[c]! - col) * vein * 0.85;
      img.data[k + c] = col;
    }
    img.data[k + 3] = 255;
  }
  ctx.putImageData(img, x, y);
}

// ------------------------------------------------------------------ cloth

export function drawFelt(ctx: Ctx, w: number, h: number, base: string, seed: number, amount = 0.05): void {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  const r = rng(seed);
  const dots = Math.round(w * h * 0.03);
  for (let i = 0; i < dots; i++) {
    ctx.fillStyle = r() < 0.5 ? `rgba(255,255,255,${amount * r()})` : `rgba(0,0,0,${amount * 1.4 * r()})`;
    ctx.fillRect(r() * w, r() * h, 1.2, 1.2);
  }
}

// ------------------------------------------------------------------ baked light

/** Paint a soft pool of light (or shadow when `alpha` < 0) for baked lighting. */
export function lightPool(ctx: Ctx, cx: number, cy: number, radius: number, color: string, alpha: number): void {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  const c = alpha >= 0 ? color : '#000000';
  const a = Math.abs(alpha);
  g.addColorStop(0, withAlpha(c, a)); g.addColorStop(0.45, withAlpha(c, a * 0.55)); g.addColorStop(1, withAlpha(c, 0));
  ctx.save();
  ctx.globalCompositeOperation = alpha >= 0 ? 'lighter' : 'source-over';
  ctx.fillStyle = g; ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();
}

export function vignette(ctx: Ctx, w: number, h: number, strength: number, cx = w / 2, cy = h / 2): void {
  const g = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.15, cx, cy, Math.max(w, h) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

export function verticalShade(ctx: Ctx, w: number, h: number, top: number, bottom: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, `rgba(0,0,0,${top})`); g.addColorStop(0.55, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${bottom})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

export function withAlpha(c: string, a: number): string {
  if (c.startsWith('rgb(')) return c.replace('rgb(', 'rgba(').replace(')', `,${a})`);
  const [r, g, b] = hex(c);
  return `rgba(${r},${g},${b},${a})`;
}

// ------------------------------------------------------------------ patterns

/** Herringbone parquet. */
export function drawParquet(ctx: Ctx, w: number, h: number, tone: WoodTone, seed: number, plank = 48): void {
  const r = rng(seed);
  ctx.fillStyle = tone.dark; ctx.fillRect(0, 0, w, h);
  const pw = plank, ph = plank / 4;
  for (let row = -2; row < h / ph + 4; row++) {
    for (let col = -2; col < w / pw + 4; col++) {
      const bx = col * pw + (row % 2) * pw / 2, by = row * ph * 2;
      for (const dir of [0, 1]) {
        ctx.save();
        ctx.translate(bx + dir * ph, by + dir * ph);
        ctx.rotate(dir ? -Math.PI / 4 : Math.PI / 4);
        const shade = 0.85 + r() * 0.3;
        drawWood(ctx, 0, 0, pw, ph - 1, { ...tone, base: mix('#000000', tone.base, shade) }, Math.floor(r() * 1e6), 0.5);
        ctx.restore();
      }
    }
  }
}

/** Eight-point star (khatam) lattice in the style of Islamic geometric art. */
export function drawGirih(ctx: Ctx, w: number, h: number, cell: number, ground: string, line: string, accent: string, lw = 2): void {
  ctx.fillStyle = ground; ctx.fillRect(0, 0, w, h);
  const star = (cx: number, cy: number, R: number, rot = 0) => {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const rr = i % 2 === 0 ? R : R * 0.62;
      const a = rot + (i * Math.PI) / 8;
      const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };
  for (let y = 0; y <= h + cell; y += cell) for (let x = 0; x <= w + cell; x += cell) {
    star(x, y, cell * 0.42, Math.PI / 8);
    ctx.fillStyle = accent; ctx.globalAlpha = 0.35; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    // Cross-shaped connectors between stars.
    ctx.beginPath();
    ctx.moveTo(x + cell * 0.42, y); ctx.lineTo(x + cell * 0.58, y);
    ctx.moveTo(x, y + cell * 0.42); ctx.lineTo(x, y + cell * 0.58);
    ctx.stroke();
    star(x + cell / 2, y + cell / 2, cell * 0.16, 0);
    ctx.stroke();
  }
}

/** A Persian-style rug: field, medallion, borders. */
export function drawRug(ctx: Ctx, w: number, h: number, seed: number, field = '#7a1f1c', border = '#1d2a4a', gold = '#c9a24a'): void {
  const r = rng(seed);
  ctx.fillStyle = border; ctx.fillRect(0, 0, w, h);
  const m = Math.min(w, h) * 0.09;
  ctx.fillStyle = gold; ctx.fillRect(m * 0.35, m * 0.35, w - m * 0.7, h - m * 0.7);
  ctx.fillStyle = border; ctx.fillRect(m * 0.5, m * 0.5, w - m, h - m);
  // Border motifs.
  ctx.fillStyle = gold;
  for (let x = m; x < w - m; x += m * 0.6) { diamond(ctx, x, m * 0.75, m * 0.18); diamond(ctx, x, h - m * 0.75, m * 0.18); }
  for (let y = m; y < h - m; y += m * 0.6) { diamond(ctx, m * 0.75, y, m * 0.18); diamond(ctx, w - m * 0.75, y, m * 0.18); }
  ctx.fillStyle = field; ctx.fillRect(m, m, w - 2 * m, h - 2 * m);
  // Field scatter.
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = r() < 0.5 ? withAlpha(gold, 0.35) : withAlpha('#e8dcc0', 0.18);
    diamond(ctx, m + r() * (w - 2 * m), m + r() * (h - 2 * m), 2 + r() * 5);
  }
  // Medallion.
  const cx = w / 2, cy = h / 2;
  for (let k = 0; k < 5; k++) {
    ctx.fillStyle = [gold, border, '#e8dcc0', field, gold][k]!;
    diamond(ctx, cx, cy, Math.min(w, h) * (0.3 - k * 0.05));
  }
  felt(ctx, w, h, seed);
}

function felt(ctx: Ctx, w: number, h: number, seed: number) {
  const r = rng(seed + 3);
  for (let i = 0; i < w * h * 0.02; i++) {
    ctx.fillStyle = `rgba(0,0,0,${r() * 0.12})`;
    ctx.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
}

function diamond(ctx: Ctx, x: number, y: number, s: number) {
  ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill();
}

/** Rows of book spines on shelves. */
export function drawBookshelf(ctx: Ctx, w: number, h: number, seed: number, wood: WoodTone, shelves = 5): void {
  const r = rng(seed);
  drawWood(ctx, 0, 0, w, h, wood, seed + 1, 1.5);
  const shelfH = h / shelves;
  const palette = ['#6b1e1e', '#1f3a5a', '#2c4a2a', '#5a4220', '#3a2a4a', '#7a5a2a', '#202020', '#8a6a4a', '#4a1a2a', '#2a4a4a'];
  for (let s = 0; s < shelves; s++) {
    const y0 = s * shelfH + shelfH * 0.1, y1 = (s + 1) * shelfH - shelfH * 0.08;
    ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(w * 0.02, y0, w * 0.96, y1 - y0);
    let x = w * 0.03;
    while (x < w * 0.96) {
      const bw = 6 + r() * 16, bh = (y1 - y0) * (0.68 + r() * 0.3);
      if (r() < 0.05) { x += bw * 2; continue; } // a gap
      const col = palette[Math.floor(r() * palette.length)]!;
      const g = ctx.createLinearGradient(x, 0, x + bw, 0);
      g.addColorStop(0, mix('#000000', col, 0.6)); g.addColorStop(0.4, col); g.addColorStop(1, mix('#000000', col, 0.5));
      ctx.fillStyle = g; ctx.fillRect(x, y1 - bh, bw - 1, bh);
      if (r() < 0.6) { ctx.fillStyle = 'rgba(201,162,74,.55)'; ctx.fillRect(x + 1, y1 - bh * 0.85, bw - 3, 1.5); ctx.fillRect(x + 1, y1 - bh * 0.2, bw - 3, 1.5); }
      x += bw;
    }
    ctx.fillStyle = mix('#000000', wood.base, 0.8); ctx.fillRect(0, y1, w, shelfH * 0.08);
  }
}

// ------------------------------------------------------------------ surface relief

/**
 * Normal map and roughness map from a painted surface: grain and figure (luminance) become
 * a faint relief, dark joints and pores become grooves, and the darker grain lines are a
 * touch rougher than the polished wood between them, so light breaks across the grain
 * under the varnish instead of sliding over a flat picture.
 * Returns [normal, metallic-roughness] textures (glTF channel order: G roughness, B metal).
 */
export function reliefMaps(scene: Scene, src: DynamicTexture, size: number, o: { strength: number; roughness: number; roughVar: number; name: string }): [DynamicTexture, DynamicTexture] {
  const srcCanvas = (src.getContext() as unknown as Ctx).canvas as HTMLCanvasElement;
  const N = Math.min(size, 1024);
  const work = document.createElement('canvas'); work.width = N; work.height = N;
  const wctx = work.getContext('2d', { willReadFrequently: true })!;
  wctx.drawImage(srcCanvas, 0, 0, N, N);
  const px = wctx.getImageData(0, 0, N, N).data;
  const lum = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) lum[i] = (px[i * 4]! * 0.3 + px[i * 4 + 1]! * 0.59 + px[i * 4 + 2]! * 0.11) / 255;
  const at = (x: number, y: number) => lum[Math.min(N - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))]!;
  const normal = new DynamicTexture(`${o.name}_n`, { width: N, height: N }, scene, true);
  const rough = new DynamicTexture(`${o.name}_mr`, { width: N, height: N }, scene, true);
  const nctx = normal.getContext() as unknown as Ctx, rctx = rough.getContext() as unknown as Ctx;
  const nimg = nctx.createImageData(N, N), rimg = rctx.createImageData(N, N);
  const k = o.strength * (N / 512);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k;
    const inv = 1 / Math.hypot(dx, dy, 1);
    const i = (y * N + x) * 4;
    nimg.data[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
    nimg.data[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
    nimg.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    nimg.data[i + 3] = 255;
    // Rougher in the dark grain and pores, smoother on the light figure.
    const l = at(x, y);
    const r = Math.min(1, Math.max(0.04, o.roughness + (0.5 - l) * o.roughVar * 2));
    rimg.data[i] = 255; rimg.data[i + 1] = Math.round(r * 255); rimg.data[i + 2] = 0; rimg.data[i + 3] = 255;
  }
  nctx.putImageData(nimg, 0, 0); rctx.putImageData(rimg, 0, 0);
  normal.update(false); rough.update(false);
  for (const t of [normal, rough]) { t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE; t.anisotropicFilteringLevel = 8; }
  return [normal, rough];
}
