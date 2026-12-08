import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine.js';
import type { Scene } from '@babylonjs/core/scene.js';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation.js';

export interface PerfSample {
  fps: number;
  frameMs: number;
  worstMs: number;
  drawCalls: number;
  triangles: number;
  renderWidth: number;
  renderHeight: number;
  /** MB, Chromium only. */
  jsHeapMb?: number;
  jsHeapLimitMb?: number;
  textures: number;
}

/** Rolling 1 s performance window: real frame intervals, not engine estimates. */
export class PerfMonitor {
  private times: number[] = [];
  private last = 0;
  private inst: SceneInstrumentation;
  constructor(private engine: AbstractEngine, private scene: Scene) {
    this.inst = new SceneInstrumentation(scene);
    this.inst.captureFrameTime = false;
    scene.onAfterRenderObservable.add(() => {
      const now = performance.now();
      // Rendering is on demand: a gap means the scene was idle, not a slow frame.
      if (this.last && now - this.last < 250) this.times.push(now - this.last);
      this.last = now;
      if (this.times.length > 240) this.times.shift();
    });
  }
  /** Average fps over the last ~second. */
  sample(): PerfSample {
    let sum = 0, n = 0, worst = 0;
    for (let i = this.times.length - 1; i >= 0 && sum < 1000; i--) {
      const t = this.times[i]!; sum += t; n++; if (t > worst) worst = t;
    }
    const frameMs = n ? sum / n : 0;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const s: PerfSample = {
      fps: frameMs ? 1000 / frameMs : 0,
      frameMs,
      worstMs: worst,
      drawCalls: this.inst.drawCallsCounter.current,
      triangles: Math.round(this.scene.getActiveIndices() / 3),
      renderWidth: this.engine.getRenderWidth(),
      renderHeight: this.engine.getRenderHeight(),
      textures: this.scene.textures.length,
    };
    if (mem) { s.jsHeapMb = mem.usedJSHeapSize / 1048576; s.jsHeapLimitMb = mem.jsHeapSizeLimit / 1048576; }
    return s;
  }
  /** Mark a pause (tab hidden etc.) so the gap is not counted. */
  reset(): void { this.times = []; this.last = 0; }
}
