// Draws the app icons (PNG) from one SVG: a brass knight on walnut. node tools/icons/build-icons.mjs
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
const out = new URL('../../apps/web/public/icons/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
// Knight silhouette path (original drawing, 100x100 box).
const knight = 'M30 86h44l-3-8H33zM35 76h34c-1-10-4-17-9-24 4 1 9 4 12 8l5-5c-3-9-9-15-16-19l1-8-6 4c-6-2-13-1-18 3l-8 8-8 13 5 5 9-6c3 1 6 0 8-2-3 7-8 13-9 23z';
const svg = (size, pad, round) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
<defs><radialGradient id="g" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="#3a2516"/><stop offset="1" stop-color="#0b0907"/></radialGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0d38a"/><stop offset="1" stop-color="#a87e33"/></linearGradient></defs>
<rect width="100" height="100" rx="${round}" fill="url(#g)"/>
<g transform="translate(${pad} ${pad}) scale(${(100 - 2 * pad) / 100})"><path d="${knight}" fill="url(#b)"/>
<rect x="18" y="90" width="64" height="2.5" rx="1.2" fill="#c9a24a" opacity=".6"/></g></svg>`;
const jobs = [['icon-192.png', 192, 8, 22], ['icon-512.png', 512, 8, 22], ['maskable-512.png', 512, 18, 0], ['apple-touch-icon.png', 180, 10, 0]];
for (const [name, size, pad, round] of jobs) await sharp(Buffer.from(svg(size, pad, round))).png().toFile(out + name);
console.log('icons written');
