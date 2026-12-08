/**
 * Synthesised wood sounds for the spike (no audio files to download).
 * Phase 1 replaces these with recorded Foley layered by piece weight and board material.
 */
export class Sound {
  enabled = true;
  private ctx: AudioContext | null = null;

  unlock(): void {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      void this.ctx.resume();
    } catch { this.ctx = null; }
  }

  /** A piece set down on wood. `force` ≈ 0.5..1.6. */
  place(force = 1, heavy = false): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    const gain = Math.min(1, 0.35 * force);
    // Body: a short low thump.
    const o = c.createOscillator();
    const og = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(heavy ? 150 : 190, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.09);
    og.gain.setValueAtTime(gain, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(og).connect(c.destination);
    o.start(t); o.stop(t + 0.13);
    // Click: band-passed noise for the felt-on-wood contact.
    const len = Math.floor(c.sampleRate * 0.05);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const n = c.createBufferSource();
    n.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = heavy ? 1300 : 1800; bp.Q.value = 1.4;
    const ng = c.createGain();
    ng.gain.value = gain * 0.9;
    n.connect(bp).connect(ng).connect(c.destination);
    n.start(t);
  }

  lift(): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    const len = Math.floor(c.sampleRate * 0.03);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const n = c.createBufferSource();
    n.buffer = buf;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 2500;
    const g = c.createGain();
    g.gain.value = 0.06;
    n.connect(hp).connect(g).connect(c.destination);
    n.start(t);
  }

  capture(): void {
    this.place(1.2, true);
    setTimeout(() => this.place(0.7, false), 90);
  }
}
