/**
 * 2D board themes: each one a board (frame + squares, drawn here as one SVG) and a matching
 * piece set. All art is original vector work generated in code, so it stays crisp at every
 * size and costs one cached image per theme.
 *
 * Board art uses a 1000×1000 canvas; the playing field sits `pad` units inside the frame.
 * Highlights (last move, selection, legal moves, check) are coloured per theme so they stay
 * readable on dark, glowing, glassy and textured boards alike.
 */
import type { PieceSetId } from './pieces2d.ts';

export interface Theme2D {
  id: string;
  name: string;
  pieces: PieceSetId;
  /** Frame width, in thousandths of the board (0: a thin box-shadow frame like the old boards). */
  pad: number;
  light: string; dark: string;
  coordLight: string; coordDark: string;
  select: string; last: string;
  /** Outline drawn around last-move squares on busy boards (transparent when not needed). */
  lastRing?: string;
  /** Legal-move dot / capture ring colour, and the halo that keeps it readable on any square. */
  hint: string; hintRing?: string;
  frame: string;
  radius?: number;
  /** Full board art (frame and squares) as an SVG string; flat colours when absent. */
  art?: () => string;
}

const S = (pad: number) => (1000 - 2 * pad) / 8;

/** One path of all dark squares (a1 is dark) inside the field. */
function darkPath(pad: number): string {
  const s = S(pad);
  let d = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 1) d += `M${(pad + x * s).toFixed(2)} ${(pad + y * s).toFixed(2)}h${s.toFixed(2)}v${s.toFixed(2)}h${(-s).toFixed(2)}z`;
  return d;
}
/** Frame band: outer square minus the field (even-odd). */
const band = (pad: number, inset = 0) => `M${inset} ${inset}H${1000 - inset}V${1000 - inset}H${inset}Z M${pad} ${pad}V${1000 - pad}H${1000 - pad}V${pad}Z`;
const field = (pad: number) => `x="${pad}" y="${pad}" width="${1000 - 2 * pad}" height="${1000 - 2 * pad}"`;
const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">${inner}</svg>`;
/** Square frame line at `at` units from the edge. */
const ring = (at: number, stroke: string, w: number, extra = '') => `<rect x="${at}" y="${at}" width="${1000 - 2 * at}" height="${1000 - 2 * at}" fill="none" stroke="${stroke}" stroke-width="${w}" ${extra}/>`;
/** The same element at the four corners (drawn for the top-left corner). */
const corners = (g: string) => [0, 90, 180, 270].map((a) => `<g transform="rotate(${a} 500 500)">${g}</g>`).join('');

/** Deterministic pseudo-random numbers, so the art is identical on every load. */
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }

// ---------------------------------------------------------------- the boards

function classicArt(): string {
  const p = 30;
  return svg(`<rect width="1000" height="1000" fill="#16120F"/>${ring(7, '#5F4730', 6)}${ring(17, '#C0A483', 3)}`
    + corners(`<path d="M5 5 L30 30" stroke="#C0A483" stroke-width="3"/>`)
    + `<rect ${field(p)} fill="#E3D2B8"/><path d="${darkPath(p)}" fill="#5F4730"/>`);
}

function arabesqueArt(): string {
  const p = 54;
  // An eight-pointed star (two squares) with a small knot, repeated along the band in gold.
  const star = (cx: number, cy: number, r: number) => `<g transform="translate(${cx} ${cy})"><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}"/><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" transform="rotate(45)"/><circle r="${r * 0.32}"/></g>`;
  const stars: string[] = [];
  const n = 12, step = (1000 - 2 * p) / n;
  for (let i = 0; i <= n; i++) {
    const t = p + i * step;
    if (i > 0 && i < n) for (const [x, y] of [[t, p / 2], [t, 1000 - p / 2], [p / 2, t], [1000 - p / 2, t]] as const) stars.push(star(x, y, 9));
  }
  const vines = [p / 2].map((m) => `<path d="M${p} ${m} H${1000 - p} M${p} ${1000 - m} H${1000 - p} M${m} ${p} V${1000 - p} M${1000 - m} ${p} V${1000 - p}" stroke="#c9a24a" stroke-width="1.6" stroke-dasharray="4 ${step - 4}" stroke-dashoffset="${-step / 2 + 2}"/>`).join('');
  const corner = `<g fill="none" stroke="#e0b95a" stroke-width="2.4">${star(p / 2, p / 2, 15)}${star(p / 2, p / 2, 8)}</g>`;
  return svg(`<rect width="1000" height="1000" fill="#0f4c58"/>`
    + `<g fill="none" stroke="#c9a24a" stroke-width="2">${stars.join('')}</g>${vines}`
    + ring(6, '#d8b25a', 3) + ring(p - 7, '#d8b25a', 3) + corners(corner)
    + `<rect ${field(p)} fill="#efe3c4"/><path d="${darkPath(p)}" fill="#155c6c"/>`);
}

function woodArt(): string {
  const p = 46;
  const grain = (id: string, seed: number, fx: string, a: number) => `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${fx}" numOctaves="3" seed="${seed}"/><feColorMatrix values="0 0 0 0 .25  0 0 0 0 .12  0 0 0 0 .03  ${a} 0 0 0 ${-a * 0.42}"/></filter>`;
  return svg(`<defs>${grain('g1', 4, '.004 .09', 1.4)}${grain('g2', 9, '.09 .004', 1.4)}`
    + `<linearGradient id="fr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a4719"/><stop offset="1" stop-color="#5a2a0c"/></linearGradient></defs>`
    + `<path d="${band(p)}" fill="url(#fr)" fill-rule="evenodd"/><rect width="1000" height="1000" filter="url(#g2)" opacity=".55"/>`
    + corners(`<path d="M0 0 L${p} ${p}" stroke="#3a1a06" stroke-width="3"/>`) + ring(2, '#3a1a06', 4) + ring(p - 2, '#3a1a06', 4)
    + `<rect ${field(p)} fill="#E3D2B8"/><path d="${darkPath(p)}" fill="#5F4730"/><rect ${field(p)} filter="url(#g1)" opacity=".5"/>`);
}

function marbleArt(): string {
  const p = 48;
  const veins = (id: string, seed: number, c: string, a: number) => `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="turbulence" baseFrequency=".006 .012" numOctaves="4" seed="${seed}"/><feColorMatrix values="0 0 0 0 ${c}  0 0 0 0 ${c}  0 0 0 0 ${c}  ${-a} 0 0 0 ${a * 0.18}"/></filter>`;
  const flourish = `<g fill="none" stroke="#c49a3c" stroke-width="3" stroke-linecap="round"><path d="M8 60 C8 30 30 8 60 8"/><path d="M14 84 C18 46 46 18 84 14"/><path d="M22 22 C34 34 40 30 44 22 C48 14 40 8 34 12"/><path d="M22 22 C34 34 30 40 22 44 C14 48 8 40 12 34"/><circle cx="22" cy="22" r="4" fill="#c49a3c"/></g>`;
  return svg(`<defs>${veins('v1', 7, '.45', 1.6)}${veins('v2', 3, '.55', 1.2)}</defs>`
    + `<rect width="1000" height="1000" fill="#f3f0e9"/><rect width="1000" height="1000" filter="url(#v1)"/>`
    + ring(p - 8, '#c49a3c', 3) + corners(flourish)
    + `<rect ${field(p)} fill="#f4f1eb"/><rect ${field(p)} filter="url(#v2)" opacity=".7"/><path d="${darkPath(p)}" fill="#1f3244"/>`);
}

function neonArt(): string {
  const p = 34, s = S(p);
  let grid = '';
  for (let i = 0; i <= 8; i++) { const t = (p + i * s).toFixed(2); grid += `M${t} ${p}V${1000 - p}M${p} ${t}H${1000 - p}`; }
  const bracket = `<path d="M10 90 V10 H90" fill="none" stroke-width="6"/>`;
  return svg(`<defs><linearGradient id="n" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#19c8ff"/><stop offset=".55" stop-color="#6a5cff"/><stop offset="1" stop-color="#ff2f7a"/></linearGradient>`
    + `<filter id="b" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5"/></filter></defs>`
    + `<rect width="1000" height="1000" fill="#060a12"/><rect ${field(p)} fill="#0e1626"/><path d="${darkPath(p)}" fill="#09101c"/>`
    + `<g stroke="url(#n)"><path d="${grid}" stroke-width="5" filter="url(#b)" opacity=".7"/><path d="${grid}" stroke-width="1.6" opacity=".75"/>`
    + `${ring(16, 'url(#n)', 9, 'filter="url(#b)"')}${ring(16, 'url(#n)', 3)}</g>`
    + `<g stroke="url(#n)">${corners(bracket)}</g>`);
}

function retroArt(): string {
  const p = 40;
  return svg(`<rect width="1000" height="1000" fill="#f5e6c6"/>${ring(14, '#e5683a', 3)}`
    + corners(`<circle cx="14" cy="14" r="18" fill="#e5683a"/>`)
    + `<rect ${field(p)} fill="#f8ead0"/><path d="${darkPath(p)}" fill="#e8693d"/>`);
}

function pixelArt(): string {
  const p = 48, u = 12; // frame pixel = 12 units, square pixel = 1/8 of a square
  const r = rng(11);
  const fr: Record<string, string> = { '#8a4f1c': '', '#a8652a': '', '#6b3a12': '', '#c07a36': '' };
  const keys = Object.keys(fr);
  for (let y = 0; y < 1000; y += u) for (let x = 0; x < 1000; x += u) {
    if (x >= p && x < 1000 - p && y >= p && y < 1000 - p) continue;
    const k = keys[Math.floor(r() * 10) % 4 === 0 ? Math.floor(r() * 4) : 0]!;
    fr[k] += `M${x} ${y}h${u}v${u}h${-u}z`;
  }
  const s = S(p), q = s / 8;
  let lightDots = '', darkDots = '';
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    if (r() > 0.16) continue;
    const dark = ((x >> 3) + (y >> 3)) % 2 === 1;
    const c = `M${(p + x * q).toFixed(1)} ${(p + y * q).toFixed(1)}h${q.toFixed(1)}v${q.toFixed(1)}h${(-q).toFixed(1)}z`;
    if (dark) darkDots += c; else lightDots += c;
  }
  return svg(`<g shape-rendering="crispEdges">${keys.map((k) => `<path fill="${k}" d="${fr[k]}"/>`).join('')}`
    + `<path d="M0 0H1000V${u / 2}H0Z M0 ${1000 - u / 2}H1000V1000H0Z M0 0V1000H${u / 2}V0Z M${1000 - u / 2} 0V1000H1000V0Z" fill="#3e1f08"/>`
    + `<rect x="${p - u / 2}" y="${p - u / 2}" width="${1000 - 2 * p + u}" height="${1000 - 2 * p + u}" fill="#3e1f08"/>`
    + `<rect ${field(p)} fill="#f1cf8e"/><path d="${darkPath(p)}" fill="#9b5524"/>`
    + `<path d="${lightDots}" fill="#e2b974"/><path d="${darkDots}" fill="#874619"/></g>`);
}

function glassArt(): string {
  const p = 42;
  return svg(`<defs><linearGradient id="fr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eef6ff"/><stop offset=".5" stop-color="#c6d6e8"/><stop offset="1" stop-color="#e7f0fa"/></linearGradient>`
    + `<linearGradient id="sh" x1="0" y1="0" x2="1" y2="1"><stop offset=".2" stop-color="#fff" stop-opacity="0"/><stop offset=".3" stop-color="#fff" stop-opacity=".3"/><stop offset=".36" stop-color="#fff" stop-opacity="0"/><stop offset=".58" stop-color="#fff" stop-opacity="0"/><stop offset=".62" stop-color="#fff" stop-opacity=".2"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
    + `<rect width="1000" height="1000" rx="30" fill="url(#fr)"/><rect x="3" y="3" width="994" height="994" rx="28" fill="none" stroke="#fff" stroke-width="4" opacity=".8"/>`
    + ring(p - 5, '#9fb5cc', 3) + corners(`<circle cx="22" cy="22" r="6" fill="#fff" stroke="#9fb5cc" stroke-width="2"/>`)
    + `<rect ${field(p)} fill="#e6eef7"/><path d="${darkPath(p)}" fill="#a6bfd8"/><rect ${field(p)} fill="url(#sh)"/>`);
}

function runesArt(): string {
  const p = 58, s = S(p);
  const r = rng(5);
  const glyphs = ['M0 -12 V12 M0 -12 L9 -4 M0 -2 L9 6', 'M-6 -12 V12 M-6 -12 L6 -4 L-6 4 L6 12', 'M0 -12 V12 M-8 -4 L0 -12 L8 -4', 'M-7 -12 V12 M7 -12 V12 M-7 -12 L7 0 M7 -12 L-7 0', 'M0 -12 V12 M-8 -12 L8 12', 'M-8 -12 L0 0 L8 -12 M0 0 V12', 'M-7 12 V-12 L0 -2 L7 -12 V12'];
  // Stone blocks along the frame, each with a rune.
  const n = 12, step = 1000 / n;
  let blocks = '', runes = '';
  const block = (x: number, y: number, w: number, h: number) => {
    const shade = ['#cdbf9f', '#c4b594', '#d6c9aa', '#bcac8a'][Math.floor(r() * 4)]!;
    blocks += `<rect x="${x + 2}" y="${y + 2}" width="${w - 4}" height="${h - 4}" rx="3" fill="${shade}"/>`;
    runes += `<path d="${glyphs[Math.floor(r() * glyphs.length)]}" transform="translate(${x + w / 2} ${y + h / 2}) scale(1.25)"/>`;
  };
  for (let i = 0; i < n; i++) { block(i * step, 0, step, p); block(i * step, 1000 - p, step, p); }
  for (let i = 1; i < n - 1; i++) { block(0, i * step, p, step); block(1000 - p, i * step, p, step); }
  // A few faint runes on the squares, kept well below piece contrast.
  let sq = '';
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(r() * 8), y = Math.floor(r() * 8);
    sq += `<path d="${glyphs[i % glyphs.length]}" transform="translate(${p + (x + 0.5) * s} ${p + (y + 0.5) * s}) scale(1.6)"/>`;
  }
  return svg(`<defs><filter id="st" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="3" seed="2"/><feColorMatrix values="0 0 0 0 .2  0 0 0 0 .18  0 0 0 0 .14  1.3 0 0 0 -.62"/></filter>`
    + `<filter id="cr" x="0" y="0" width="100%" height="100%"><feTurbulence type="turbulence" baseFrequency=".02" numOctaves="2" seed="8"/><feColorMatrix values="0 0 0 0 .1  0 0 0 0 .09  0 0 0 0 .07  -3 0 0 0 .32"/></filter></defs>`
    + `<rect width="1000" height="1000" fill="#5d5546"/>${blocks}`
    + `<g fill="none" stroke="#1d8c7c" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${runes}</g>`
    + `<rect ${field(p)} fill="#d8cdb0"/><path d="${darkPath(p)}" fill="#4a4842"/>`
    + `<rect ${field(p)} filter="url(#st)" opacity=".8"/><rect ${field(p)} filter="url(#cr)" opacity=".7"/>`
    + `<g fill="none" stroke="#2aa893" stroke-width="2.2" stroke-linecap="round" opacity=".28">${sq}</g>`
    + ring(p - 1, '#2e2a22', 3));
}

function watercolorArt(): string {
  const p = 46;
  return svg(`<defs><filter id="wc" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="3" seed="4" result="n"/>`
    + `<feDisplacementMap in="SourceGraphic" in2="n" scale="9" xChannelSelector="R" yChannelSelector="G" result="d"/>`
    + `<feTurbulence type="fractalNoise" baseFrequency=".012" numOctaves="2" seed="9" result="m"/><feColorMatrix in="m" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1.4 -.25" result="ma"/>`
    + `<feComposite in="d" in2="ma" operator="in" result="patch"/><feMerge><feMergeNode in="d"/><feMergeNode in="patch"/></feMerge></filter>`
    + `<filter id="pp" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".02" numOctaves="4" seed="1"/><feColorMatrix values="0 0 0 0 .55  0 0 0 0 .42  0 0 0 0 .25  0 0 0 .5 -.05"/></filter>`
    + `<filter id="sk"><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="6"/><feDisplacementMap in="SourceGraphic" scale="5"/></filter></defs>`
    + `<rect width="1000" height="1000" fill="#efe2c6"/><rect width="1000" height="1000" filter="url(#pp)" opacity=".55"/>`
    + `<g filter="url(#sk)" fill="none" stroke="#5a4a36" stroke-width="2.4">${ring(p - 8, '#5a4a36', 2.4)}${ring(12, '#5a4a36', 1.6, 'opacity=".6"')}</g>`
    + corners(`<path d="M14 70 C20 40 40 20 70 14 M26 40 C30 32 34 28 40 26" fill="none" stroke="#6d5a40" stroke-width="2" opacity=".7"/>`)
    + `<rect ${field(p)} fill="#f5ecda"/><path d="${darkPath(p)}" fill="#7d9cc2" opacity=".85" filter="url(#wc)"/>`);
}

export const THEMES_2D: readonly Theme2D[] = [
  { id: 'green', name: 'ألوان شطرنج العرب', pieces: 'classic', pad: 30, light: '#E3D2B8', dark: '#5F4730', coordLight: '#5F4730', coordDark: '#E9DCC6',
    select: 'rgba(103,162,93,.5)', last: 'rgba(103,162,93,.42)', hint: 'rgba(22,18,15,.3)', frame: '#16120F', art: classicArt },
  { id: 'arabesque', name: 'الزخرفة العربية', pieces: 'arabesque', pad: 54, light: '#efe3c4', dark: '#155c6c', coordLight: '#155c6c', coordDark: '#f3e6c4',
    select: 'rgba(240,200,80,.55)', last: 'rgba(235,190,60,.48)', hint: 'rgba(5,40,48,.38)', hintRing: 'rgba(255,240,200,.5)', frame: '#0f4c58', art: arabesqueArt },
  { id: 'walnut', name: 'الخشب الدافئ', pieces: 'wood', pad: 46, light: '#E3D2B8', dark: '#5F4730', coordLight: '#5F4730', coordDark: '#E9DCC6',
    select: 'rgba(103,162,93,.55)', last: 'rgba(103,162,93,.45)', hint: 'rgba(22,18,15,.33)', frame: '#16120F', art: woodArt },
  { id: 'marble', name: 'الرخام الأبيض', pieces: 'marble', pad: 48, light: '#f4f1eb', dark: '#1f3244', coordLight: '#1f3244', coordDark: '#e8dcb8',
    select: 'rgba(214,170,60,.55)', last: 'rgba(214,170,60,.5)', hint: 'rgba(15,30,50,.4)', hintRing: 'rgba(255,255,255,.45)', frame: '#c49a3c', art: marbleArt },
  { id: 'neon', name: 'النيون', pieces: 'neon', pad: 34, light: '#0e1626', dark: '#09101c', coordLight: '#43d4ff', coordDark: '#ff6b96',
    select: 'rgba(255,60,140,.42)', last: 'rgba(40,200,255,.3)', lastRing: 'rgba(80,220,255,.85)', hint: 'rgba(90,230,255,.8)', hintRing: 'rgba(0,0,0,.5)', frame: '#060a12', art: neonArt },
  { id: 'retro', name: 'البرتقالي القديم', pieces: 'flat', pad: 40, light: '#f8ead0', dark: '#e8693d', coordLight: '#c24a20', coordDark: '#3d1808',
    select: 'rgba(255,214,60,.55)', last: 'rgba(255,205,40,.5)', hint: 'rgba(60,25,10,.33)', frame: '#f5e6c6', art: retroArt },
  { id: 'pixel', name: 'البكسل', pieces: 'pixel', pad: 48, light: '#f1cf8e', dark: '#9b5524', coordLight: '#874619', coordDark: '#f7dfae',
    select: 'rgba(120,220,255,.45)', last: 'rgba(110,210,255,.42)', hint: 'rgba(40,15,0,.36)', frame: '#6b3a12', art: pixelArt },
  { id: 'glass', name: 'الزجاج', pieces: 'glass', pad: 42, light: '#e6eef7', dark: '#a6bfd8', coordLight: '#4d6a88', coordDark: '#22384f',
    select: 'rgba(255,196,40,.5)', last: 'rgba(255,190,40,.45)', lastRing: 'rgba(200,130,0,.55)', hint: 'rgba(20,45,80,.4)', hintRing: 'rgba(255,255,255,.55)', frame: '#c6d6e8', radius: 14, art: glassArt },
  { id: 'runes', name: 'الأحجار والرموز', pieces: 'runes', pad: 58, light: '#d8cdb0', dark: '#4a4842', coordLight: '#3d3a33', coordDark: '#e2d8be',
    select: 'rgba(60,220,190,.45)', last: 'rgba(60,210,180,.42)', lastRing: 'rgba(30,160,140,.8)', hint: 'rgba(10,10,5,.45)', hintRing: 'rgba(230,220,190,.55)', frame: '#5d5546', art: runesArt },
  { id: 'watercolor', name: 'الألوان المائية', pieces: 'watercolor', pad: 46, light: '#f5ecda', dark: '#7d9cc2', coordLight: '#4f6f97', coordDark: '#1c3150',
    select: 'rgba(255,200,60,.55)', last: 'rgba(255,196,50,.5)', lastRing: 'rgba(190,130,0,.5)', hint: 'rgba(25,40,80,.38)', hintRing: 'rgba(255,250,235,.5)', frame: '#efe2c6', art: watercolorArt },
  { id: 'slate', name: 'أزرق البطولات', pieces: 'classic', pad: 0, light: '#dee3e6', dark: '#7d97a8', coordLight: '#5a7486', coordDark: '#18293a',
    select: 'rgba(120,200,255,.45)', last: 'rgba(155,200,0,.38)', hint: 'rgba(20,30,40,.3)', frame: '#3c5566' },
  { id: 'dark', name: 'الوضع الداكن', pieces: 'classic', pad: 0, light: '#7f868f', dark: '#454b54', coordLight: '#23272d', coordDark: '#a8aeb6',
    select: 'rgba(230,190,90,.5)', last: 'rgba(230,190,90,.36)', hint: 'rgba(0,0,0,.35)', hintRing: 'rgba(255,255,255,.25)', frame: '#24282e' },
];

export const theme2dById = (id: string): Theme2D => THEMES_2D.find((t) => t.id === id) ?? THEMES_2D[0]!;

const artCache = new Map<string, string>();
/** CSS background for a theme's whole board (frame and squares), or null for flat themes. */
export function boardArtUrl(t: Theme2D): string | null {
  if (!t.art) return null;
  let u = artCache.get(t.id);
  if (!u) { u = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(t.art())}")`; artCache.set(t.id, u); }
  return u;
}
