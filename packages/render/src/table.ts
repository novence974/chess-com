import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import type { Scene } from '@babylonjs/core/scene.js';

/** Procedural walnut table top drawn once on a canvas (no download). */
export function walnutTexture(scene: Scene, size = 1024): DynamicTexture {
  const tex = new DynamicTexture('walnut', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, size, 0);
  g.addColorStop(0, '#3b2416'); g.addColorStop(0.5, '#4a2d1b'); g.addColorStop(1, '#382114');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  // Seeded pseudo random so every client draws the same table.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 420; i++) {
    const y0 = rnd() * size;
    const amp = 2 + rnd() * 14, freq = 0.002 + rnd() * 0.01, phase = rnd() * 6.28;
    const dark = rnd() < 0.55;
    ctx.strokeStyle = dark ? `rgba(20,10,4,${0.05 + rnd() * 0.12})` : `rgba(120,78,44,${0.04 + rnd() * 0.08})`;
    ctx.lineWidth = 0.6 + rnd() * 2.4;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 8) {
      const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1 + phase) * amp * 0.25;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  tex.update(true);
  tex.wrapU = tex.wrapV = 1; // WRAP
  return tex;
}
