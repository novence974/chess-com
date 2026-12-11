/**
 * «شطرنج العرب» 2D piece sets: original vector pieces drawn for this app from simple geometry
 * (no third-party piece art). Every set dresses one of three silhouettes (Staunton, flat retro,
 * pixel) in its own materials: flat colour, wood grain, marble, stone with runes, glass, neon,
 * watercolour. Tuned for instant figure-ground reading at small sizes: heavy outline, generous
 * silhouettes. The board draws each piece as an <img> from a cached data URI.
 */
import { FLAT, STAUNTON, type Kind, type Shape } from './shapes2d.ts';
import { PIXEL, PIXEL_SIZE } from './pixel-sprites.ts';

export type PieceCode = `${'w' | 'b'}${Kind}`;
export type PieceSetId = 'classic' | 'arabesque' | 'wood' | 'marble' | 'neon' | 'flat' | 'pixel' | 'glass' | 'runes' | 'watercolor';

type Texture = 'grain' | 'speckle' | 'vein' | 'gloss' | 'wash';

interface Dress {
  /** Body fill, top-left to bottom-right when `fill2` is set. */
  fill: string; fill2?: string;
  ink: string; detail: string;
  stroke?: number;
  tex?: Texture; texColor?: string;
  glow?: string;
  /** A rune cut into the body (stone set). */
  rune?: string;
  opacity?: number;
}
interface PieceSet { id: PieceSetId; silhouette: 'staunton' | 'flat' | 'pixel'; w: Dress; b: Dress }

export const PIECE_SETS: Record<PieceSetId, PieceSet> = {
  classic: { id: 'classic', silhouette: 'staunton',
    w: { fill: '#f8f3e8', ink: '#1d1916', detail: '#1d1916' },
    b: { fill: '#2a2521', ink: '#0a0908', detail: '#d9cfbd' } },
  arabesque: { id: 'arabesque', silhouette: 'staunton',
    w: { fill: '#f7eedb', fill2: '#e3d3b0', ink: '#3a2a12', detail: '#b8892c' },
    b: { fill: '#1d6f7d', fill2: '#0b3f4a', ink: '#05262d', detail: '#e2b955' } },
  wood: { id: 'wood', silhouette: 'staunton',
    w: { fill: '#f6e2bd', fill2: '#ddbb83', ink: '#3b2410', detail: '#8a5a2b', tex: 'grain', texColor: '#a87a42' },
    b: { fill: '#a65c26', fill2: '#6e3510', ink: '#2a1306', detail: '#f0c98e', tex: 'grain', texColor: '#4a2008' } },
  marble: { id: 'marble', silhouette: 'staunton',
    w: { fill: '#ffffff', fill2: '#e7e2d8', ink: '#2a2a2e', detail: '#c39a3a', tex: 'vein', texColor: '#b9b4ab' },
    b: { fill: '#34353b', fill2: '#121316', ink: '#050506', detail: '#d6ad4e', tex: 'vein', texColor: '#6c6e78' } },
  neon: { id: 'neon', silhouette: 'staunton',
    w: { fill: '#0c2a4a', fill2: '#071526', ink: '#43d4ff', detail: '#9feaff', glow: '#00b7ff', stroke: 3 },
    b: { fill: '#4a0c22', fill2: '#24050f', ink: '#ff4d7d', detail: '#ffb0c4', glow: '#ff1f5a', stroke: 3 } },
  flat: { id: 'flat', silhouette: 'flat',
    w: { fill: '#f7f0e0', ink: '#2b2622', detail: '#2b2622', stroke: 3 },
    b: { fill: '#34302c', ink: '#191613', detail: '#f7f0e0', stroke: 3 } },
  pixel: { id: 'pixel', silhouette: 'pixel',
    w: { fill: '#f4d77a', fill2: '#c99a2e', ink: '#2a1a08', detail: '#8a5f12' },
    b: { fill: '#3d5ea8', fill2: '#203a78', ink: '#0b1430', detail: '#a9c3ff' } },
  glass: { id: 'glass', silhouette: 'staunton',
    w: { fill: '#f4f9ff', fill2: '#c8d6e6', ink: '#5d7187', detail: '#7f93aa', tex: 'gloss', opacity: 0.92 },
    b: { fill: '#58606c', fill2: '#1f242b', ink: '#0d1014', detail: '#aab4c2', tex: 'gloss', opacity: 0.94 } },
  runes: { id: 'runes', silhouette: 'staunton',
    w: { fill: '#ece0c2', fill2: '#cbb98f', ink: '#3a3222', detail: '#6b5d3e', tex: 'speckle', texColor: '#9c8b66', rune: '#1f8f7f' },
    b: { fill: '#4c4a44', fill2: '#24231f', ink: '#0d0c0a', detail: '#9d988a', tex: 'speckle', texColor: '#7a776d', rune: '#3fd0b8' } },
  watercolor: { id: 'watercolor', silhouette: 'staunton',
    w: { fill: '#fbf5e8', fill2: '#eadfc6', ink: '#3b3530', detail: '#5d554c', tex: 'wash', texColor: '#c9b48c' },
    b: { fill: '#3e3c3d', fill2: '#262426', ink: '#141213', detail: '#cfc8bd', tex: 'wash', texColor: '#0d0c0c' } },
};

const RUNES: Record<Kind, string> = {
  // Simple straight-stroke marks in a 10×14 box centred on 0,0.
  k: 'M0 -7 L0 7 M0 -1 L-5 -7 M0 -1 L5 -7',
  q: 'M0 -7 L5 -2 L0 3 L-5 -2 Z M-5 7 L0 3 L5 7',
  r: 'M-4 -7 L-4 7 M-4 -7 L3 -3 L-4 1 L4 7',
  b: 'M0 -7 L0 7 M0 -7 L-5 -2 M0 -7 L5 -2',
  n: 'M-4 7 L-4 -7 L0 -2 L4 -7 L4 7',
  p: 'M0 -7 L0 7',
};
/** Where the rune sits on each piece's body. */
const RUNE_AT: Record<Kind, [number, number, number]> = {
  k: [50, 66, 0.9], q: [50, 66, 0.9], r: [50, 59, 1], b: [50, 66, 0.75], n: [55, 58, 1], p: [50, 65, 0.7],
};

function texture(t: Texture, c: string): string {
  switch (t) {
    case 'grain': return `<pattern id="t" patternUnits="userSpaceOnUse" width="7" height="100"><path d="M2 0 C4 25 0 55 3 100 M5.5 0 C6.5 40 4 70 6 100" fill="none" stroke="${c}" stroke-width=".9" opacity=".55"/></pattern>`;
    case 'speckle': return `<pattern id="t" patternUnits="userSpaceOnUse" width="13" height="11"><circle cx="2" cy="3" r="1" fill="${c}" opacity=".7"/><circle cx="8" cy="8" r=".8" fill="${c}" opacity=".6"/><circle cx="11" cy="2" r=".6" fill="#fff" opacity=".35"/></pattern>`;
    case 'vein': return `<pattern id="t" patternUnits="userSpaceOnUse" width="60" height="60"><path d="M-5 12 C12 18 18 30 33 31 S52 44 66 58 M20 -4 C24 10 38 14 42 24" fill="none" stroke="${c}" stroke-width=".9" opacity=".8"/></pattern>`;
    case 'wash': return `<pattern id="t" patternUnits="userSpaceOnUse" width="40" height="40"><circle cx="10" cy="12" r="9" fill="${c}" opacity=".16"/><circle cx="30" cy="30" r="11" fill="${c}" opacity=".12"/><circle cx="32" cy="8" r="6" fill="${c}" opacity=".1"/></pattern>`;
    case 'gloss': return `<linearGradient id="t" x1="0" y1="0" x2="1" y2="0"><stop offset=".18" stop-color="#fff" stop-opacity="0"/><stop offset=".32" stop-color="#fff" stop-opacity=".75"/><stop offset=".42" stop-color="#fff" stop-opacity="0"/><stop offset=".78" stop-color="#fff" stop-opacity=".18"/><stop offset=".9" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
  }
}

function vectorSvg(shape: Shape, d: Dress, kind: Kind): string {
  const sw = d.stroke ?? 3.4;
  const paths = [...shape.body.map((p) => `<path d="${p}"/>`), ...(shape.dots ?? []).map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`)];
  const defs: string[] = [];
  const fill = d.fill2 ? 'url(#f)' : d.fill;
  if (d.fill2) defs.push(`<linearGradient id="f" x1="0" y1="0" x2=".9" y2="1"><stop offset="0" stop-color="${d.fill}"/><stop offset="1" stop-color="${d.fill2}"/></linearGradient>`);
  if (d.tex) defs.push(texture(d.tex, d.texColor ?? '#000'));
  if (d.glow) defs.push(`<filter id="g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.6"/></filter>`);
  const out: string[] = [];
  if (defs.length) out.push(`<defs>${defs.join('')}</defs>`);
  if (d.glow) out.push(`<g fill="none" stroke="${d.glow}" stroke-width="${sw + 3}" stroke-linejoin="round" filter="url(#g)" opacity=".9">${paths.join('')}</g>`);
  // Each part: its fill, its texture, then its outline, so parts in front cover the ones behind.
  const parts = paths.map((p) => {
    const tex = d.tex ? p.replace('/>', ` fill="url(#t)" stroke="none"/>`) : '';
    return p.replace('/>', ` fill="${fill}" stroke="none"/>`) + tex + p.replace('/>', ` fill="none"/>`);
  });
  out.push(`<g stroke="${d.ink}" stroke-width="${sw}" stroke-linejoin="round"${d.opacity ? ` opacity="${d.opacity}"` : ''}>${parts.join('')}</g>`);
  if (shape.detail) out.push(`<g fill="none" stroke="${d.detail}" stroke-width="2.6" stroke-linecap="round">${shape.detail.map((p) => `<path d="${p}"/>`).join('')}</g>`);
  if (shape.eye) out.push(`<circle cx="${shape.eye[0]}" cy="${shape.eye[1]}" r="2.6" fill="${d.detail === d.ink ? d.ink : d.detail}"/>`);
  if (d.rune) {
    const [x, y, s] = RUNE_AT[kind];
    out.push(`<path d="${RUNES[kind]}" transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${d.rune}" stroke-width="${2.2 / s}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  return out.join('');
}

/** Pixel set: every grid cell is a vector square; outline, light edge and shade are added here. */
function pixelSvg(kind: Kind, d: Dress): string {
  const g = PIXEL[kind];
  const n = PIXEL_SIZE;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && g[y]![x] !== '.';
  const runs: Record<string, string[]> = { ink: [], fill: [], shade: [], light: [], detail: [] };
  for (let y = -1; y <= n; y++) for (let x = -1; x <= n; x++) {
    const c = `M${x} ${y}h1v1h-1z`;
    if (!on(x, y)) { if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) runs.ink!.push(c); continue; }
    if (g[y]![x] === 'd') runs.detail!.push(c);
    else if (!on(x - 1, y) || !on(x, y - 1)) runs.light!.push(c);
    else if (!on(x + 1, y) || !on(x, y + 1)) runs.shade!.push(c);
    else runs.fill!.push(c);
  }
  const light = d.fill, fill = mix(d.fill, d.fill2 ?? d.fill), shade = d.fill2 ?? d.fill;
  const p = (k: string, color: string) => runs[k]!.length ? `<path fill="${color}" d="${runs[k]!.join('')}"/>` : '';
  return `<g transform="translate(5.5 5.5) scale(${89 / (n + 2)}) translate(1 1)" shape-rendering="crispEdges">${p('ink', d.ink)}${p('fill', fill)}${p('light', light)}${p('shade', shade)}${p('detail', d.detail)}</g>`;
}

function mix(a: string, b: string): string {
  const h = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map((i) => Math.round((h(a, i) + h(b, i)) / 2).toString(16).padStart(2, '0')).join('');
}

export function pieceSvg(code: PieceCode, set: PieceSetId = 'classic'): string {
  const s = PIECE_SETS[set] ?? PIECE_SETS.classic;
  const kind = code[1] as Kind;
  const dress = code[0] === 'w' ? s.w : s.b;
  const inner = s.silhouette === 'pixel' ? pixelSvg(kind, dress) : vectorSvg((s.silhouette === 'flat' ? FLAT : STAUNTON)[kind], dress, kind);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="3 4 94 94">${inner}</svg>`;
}

const cache = new Map<string, string>();
export function pieceUrl(code: PieceCode, set: PieceSetId = 'classic'): string {
  const key = `${set}:${code}`;
  let u = cache.get(key);
  if (!u) { u = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pieceSvg(code, set))}`; cache.set(key, u); }
  return u;
}
export const PIECE_CODES: PieceCode[] = ['wk', 'wq', 'wr', 'wb', 'wn', 'wp', 'bk', 'bq', 'br', 'bb', 'bn', 'bp'];
