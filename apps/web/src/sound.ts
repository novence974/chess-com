/**
 * Procedural audio: every sound is synthesised at play time (no audio files).
 * Piece contacts use modal synthesis: a short contact noise exciting a few damped
 * resonances whose pitch and decay come from the board material (wood, stone, vinyl),
 * the piece's weight (a pawn is light, a king lands with authority), the piece body
 * (felt-padded wood, stone, metal) and the force of the landing. A per-venue
 * reverb (generated impulse response) and a quiet ambience bed give each room its air.
 */
export type BoardSound = 'wood' | 'stone' | 'vinyl';
export type BodySound = 'wood' | 'stone' | 'metal' | 'plastic';
export type AmbienceId = 'study' | 'majlis' | 'hall' | 'club';

const MASS: Record<string, number> = { p: 0.35, n: 0.6, b: 0.6, r: 0.75, q: 0.85, k: 1 };

const BOARD_MODES: Record<BoardSound, { f: number; d: number; g: number }[]> = {
  wood: [{ f: 190, d: 0.11, g: 1 }, { f: 430, d: 0.07, g: 0.55 }, { f: 820, d: 0.045, g: 0.35 }, { f: 1450, d: 0.03, g: 0.2 }],
  stone: [{ f: 640, d: 0.09, g: 0.6 }, { f: 1480, d: 0.16, g: 0.55 }, { f: 2650, d: 0.12, g: 0.4 }, { f: 4100, d: 0.08, g: 0.25 }],
  vinyl: [{ f: 140, d: 0.07, g: 1 }, { f: 300, d: 0.04, g: 0.4 }, { f: 620, d: 0.02, g: 0.15 }],
};
const TABLE_MODES = [{ f: 120, d: 0.13, g: 1 }, { f: 290, d: 0.08, g: 0.5 }, { f: 610, d: 0.05, g: 0.25 }];

export class Sound {
  enabled = true;
  ambienceOn = true;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private wet!: GainNode;
  private reverb!: ConvolverNode;
  private ambGain!: GainNode;
  /** Ambience bus: its own volume and a gentle low-pass so no hiss ever reaches the ear. */
  private ambBus!: GainNode;
  private sfxBus!: GainNode;
  private ambNodes: AudioNode[] = [];
  private ambTimer = 0;
  private venue: { seconds: number; wet: number; damp: number; ambience: AmbienceId } = { seconds: 0.6, wet: 0.12, damp: 3000, ambience: 'study' };
  private noiseBuf?: AudioBuffer;
  volume = 0.9;
  /** 0..1 user levels for the two independent buses. */
  sfxLevel = 0.85;
  ambienceLevel = 0.5;
  /** Kept for the end-of-game dip: the ambience bed's own gain before the bus. */
  private ambienceVolume = 0.35;

  unlock(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const c = (this.ctx = new AC({ latencyHint: 'interactive' }));
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.2;
      this.master = c.createGain(); this.master.gain.value = this.volume;
      this.master.connect(comp).connect(c.destination);
      this.sfxBus = c.createGain(); this.sfxBus.gain.value = this.sfxLevel; this.sfxBus.connect(this.master);
      this.dry = c.createGain(); this.dry.connect(this.sfxBus);
      this.reverb = c.createConvolver();
      this.wet = c.createGain(); this.reverb.connect(this.wet).connect(this.sfxBus);
      // Ambience never passes the compressor's makeup path at full band: a soft 2.6 kHz low-pass
      // removes the electronic "white-noise" edge that tires the ear over long sessions.
      const amLp = c.createBiquadFilter(); amLp.type = 'lowpass'; amLp.frequency.value = 2600; amLp.Q.value = 0.5;
      const amHp = c.createBiquadFilter(); amHp.type = 'highpass'; amHp.frequency.value = 45; amHp.Q.value = 0.5;
      this.ambBus = c.createGain(); this.ambBus.gain.value = this.ambienceLevel;
      this.ambGain = c.createGain(); this.ambGain.gain.value = 0;
      this.ambGain.connect(amHp).connect(amLp).connect(this.ambBus).connect(c.destination);
      this.noiseBuf = this.makeNoise(2);
      this.applyVenue();
      void c.resume();
    } catch { this.ctx = null; }
  }

  get ready(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  setVolume(v: number): void { this.volume = v; if (this.master) this.master.gain.value = v; }

  /** Pieces and clock (SFX) level, 0..1. */
  setSfxLevel(v: number): void { this.sfxLevel = v; if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(v, this.ctx!.currentTime, 0.05); }
  /** Room ambience level, 0..1, independent of the SFX. */
  setAmbienceLevel(v: number): void { this.ambienceLevel = v; if (this.ambBus) this.ambBus.gain.setTargetAtTime(v, this.ctx!.currentTime, 0.1); }

  setVenue(v: { seconds: number; wet: number; damp: number }, ambience: AmbienceId): void {
    this.venue = { ...v, ambience };
    this.applyVenue();
  }

  setAmbience(on: boolean): void { this.ambienceOn = on; this.startAmbience(); }

  /** Duck the room while the app is hidden. */
  suspend(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend(); else void this.ctx.resume();
  }

  private applyVenue(): void {
    const c = this.ctx;
    if (!c) return;
    this.reverb.buffer = this.makeImpulse(this.venue.seconds, this.venue.damp);
    this.wet.gain.value = this.venue.wet;
    this.startAmbience();
  }

  // ------------------------------------------------------------ building blocks

  private makeNoise(seconds: number, color: 'white' | 'pink' | 'brown' = 'white'): AudioBuffer {
    const c = this.ctx!;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (color === 'white') d[i] = w;
      else if (color === 'pink') { b0 = 0.997 * b0 + w * 0.029591; b1 = 0.985 * b1 + w * 0.032534; b2 = 0.95 * b2 + w * 0.048056; d[i] = (b0 + b1 + b2 + w * 0.05) * 2.2; }
      else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    }
    // Crossfade the loop seam.
    const f = Math.min(2048, len >> 3);
    for (let i = 0; i < f; i++) { const t = i / f; d[len - f + i] = d[len - f + i]! * (1 - t) + d[i]! * t; }
    return buf;
  }

  private makeImpulse(seconds: number, damp: number): AudioBuffer {
    const c = this.ctx!;
    const len = Math.max(1, Math.floor(c.sampleRate * seconds));
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      const k = Math.exp((-2 * Math.PI * damp) / c.sampleRate);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Early reflections then a smooth exponential tail; high frequencies die first.
        const early = i < c.sampleRate * 0.03 && Math.random() < 0.004 ? 1 : 0;
        const n = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) + early * (1 - t);
        lp = lp * k + n * (1 - k);
        d[i] = lp * (1 + (1 - t) * 0.5);
      }
    }
    return buf;
  }

  private out(node: AudioNode, wet = 1): void {
    node.connect(this.dry);
    if (wet > 0) {
      const g = this.ctx!.createGain(); g.gain.value = wet;
      node.connect(g).connect(this.reverb);
    }
  }

  private burst(t: number, dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass', dest?: AudioNode): void {
    const c = this.ctx!;
    const n = c.createBufferSource(); n.buffer = this.noiseBuf!;
    n.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(f).connect(g);
    if (dest) g.connect(dest); else this.out(g, 0.6);
    n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.02);
  }

  private modes(t: number, modes: { f: number; d: number; g: number }[], pitch: number, gain: number, decay = 1, wet = 1): void {
    const c = this.ctx!;
    const bus = c.createGain(); bus.gain.value = gain;
    this.out(bus, wet);
    for (const m of modes) {
      const o = c.createOscillator();
      o.type = 'sine';
      const f = m.f * pitch * (0.97 + Math.random() * 0.06);
      o.frequency.setValueAtTime(f * 1.04, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.02);
      const g = c.createGain();
      const d = m.d * decay;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(m.g, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d * 3);
      o.connect(g).connect(bus);
      o.start(t); o.stop(t + d * 3 + 0.02);
    }
  }

  // ------------------------------------------------------------ game sounds

  /** A piece set down. */
  place(o: { piece: string; board: BoardSound; body: BodySound; surface: 'board' | 'table'; force: number }): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime + 0.005;
    const m = MASS[o.piece] ?? 0.6;
    const force = Math.max(0.3, Math.min(1.7, o.force));
    const pitch = 1.18 - m * 0.32;
    const gain = Math.min(1, (0.16 + m * 0.2) * force);
    const modes = o.surface === 'table' ? TABLE_MODES : BOARD_MODES[o.board];
    // Contact: felt-padded bases are soft; stone and metal bodies click.
    const click = o.body === 'metal' ? 4200 : o.body === 'stone' ? 3200 : o.body === 'plastic' ? 2600 : 1900;
    const clickQ = o.body === 'wood' ? 0.9 : 1.6;
    const feltDamp = o.body === 'wood' || o.body === 'plastic' ? 0.75 : 1;
    this.burst(t, 0.025 + m * 0.015, click * (1.05 - m * 0.15), clickQ, gain * 0.55 * feltDamp);
    this.modes(t, modes, pitch, gain * 0.85, o.board === 'stone' && o.surface === 'board' ? 1 : 0.9 + m * 0.3, o.board === 'stone' ? 1.2 : 0.8);
    if (o.body === 'metal') this.modes(t, [{ f: 2300, d: 0.25, g: 0.18 }, { f: 3710, d: 0.18, g: 0.12 }, { f: 5200, d: 0.12, g: 0.06 }], 1.2 - m * 0.2, gain * 0.5, 1, 1.4);
  }

  /** Lifting a piece off the felt. */
  lift(piece: string): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const m = MASS[piece] ?? 0.6;
    this.burst(c.currentTime, 0.05, 3400, 0.7, 0.04 + m * 0.02, 'highpass');
  }

  /** Pieces touching as one takes the other's square. */
  capture(body: BodySound): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    const f = body === 'metal' ? 3600 : body === 'stone' ? 2900 : 2200;
    this.burst(t, 0.03, f, 2.2, 0.22);
    this.modes(t, [{ f: f * 0.5, d: 0.04, g: 0.6 }, { f: f * 0.83, d: 0.03, g: 0.3 }], 1, 0.12, 1, 0.6);
  }

  /** The tournament clock: a firm mechanical slap. */
  clockPress(): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    this.burst(t, 0.018, 4200, 1.1, 0.42, 'bandpass');
    this.modes(t, [{ f: 150, d: 0.05, g: 1 }, { f: 520, d: 0.03, g: 0.5 }, { f: 1900, d: 0.012, g: 0.25 }], 1, 0.4, 1, 0.5);
    this.burst(t + 0.03, 0.03, 2600, 3, 0.08);
  }

  /** Time trouble: a restrained tick, louder in the last seconds. */
  tick(urgency: number): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    this.burst(t, 0.012, 5200, 4, 0.05 + urgency * 0.07);
    this.modes(t, [{ f: 1800, d: 0.02, g: 1 }], 1, 0.03 + urgency * 0.05, 1, 0.3);
  }

  /** Check: a low, quiet swell, felt more than heard. */
  check(): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    const bus = c.createGain();
    bus.gain.setValueAtTime(0, t);
    bus.gain.linearRampToValueAtTime(0.14, t + 0.06);
    bus.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    this.out(bus, 1.4);
    for (const [f, a] of [[98, 1], [147.5, 0.6], [196.8, 0.3]] as const) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = a;
      o.connect(g).connect(bus); o.start(t); o.stop(t + 1.25);
    }
  }

  /** The end: a deep, slow resonance and silence after it. */
  gameEnd(kind: 'win' | 'loss' | 'draw'): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime + 0.05;
    const base = kind === 'win' ? 110 : kind === 'draw' ? 98 : 82.4;
    const parts = kind === 'win' ? [1, 1.5, 2, 3] : kind === 'draw' ? [1, 1.5, 2.01] : [1, 1.19, 1.5, 2.38];
    const bus = c.createGain();
    bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(0.2, t + 0.04); bus.gain.exponentialRampToValueAtTime(0.0001, t + 4.2);
    this.out(bus, 1.8);
    parts.forEach((p, i) => {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = base * p * (1 + (Math.random() - 0.5) * 0.004);
      const g = c.createGain(); g.gain.value = 0.9 / (i + 1);
      o.connect(g).connect(bus); o.start(t + i * 0.012); o.stop(t + 4.3);
    });
    // The room falls quiet for a moment.
    if (this.ambGain) {
      const a = this.ambGain.gain;
      a.cancelScheduledValues(t); a.setValueAtTime(a.value, t); a.linearRampToValueAtTime(0.0001, t + 0.6);
      a.linearRampToValueAtTime(this.ambienceOn ? this.ambienceVolume * 0.12 : 0, t + 6);
    }
  }

  /** A king laid down on the board. */
  topple(board: BoardSound): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime;
    this.modes(t, board === 'stone' ? BOARD_MODES.stone : BOARD_MODES.wood, 0.8, 0.5, 1.4, 1.2);
    this.burst(t, 0.05, 1500, 0.8, 0.25);
    this.modes(t + 0.11, BOARD_MODES[board], 0.9, 0.18, 0.8, 1);
  }

  /** Quiet UI tap. */
  ui(): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    this.burst(c.currentTime, 0.012, 3000, 2, 0.05);
  }

  // ------------------------------------------------------------ ambience

  private stopAmbience(): void {
    clearInterval(this.ambTimer);
    for (const n of this.ambNodes) { try { (n as AudioScheduledSourceNode).stop?.(); } catch { /* already stopped */ } n.disconnect(); }
    this.ambNodes = [];
  }

  private loop(color: 'white' | 'pink' | 'brown', filters: [BiquadFilterType, number, number][], gain: number): GainNode {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.makeNoise(6, color); src.loop = true;
    let node: AudioNode = src;
    for (const [type, f, q] of filters) { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; node.connect(b); node = b; this.ambNodes.push(b); }
    const g = c.createGain(); g.gain.value = gain;
    node.connect(g).connect(this.ambGain);
    src.start();
    this.ambNodes.push(src, g);
    return g;
  }

  private startAmbience(): void {
    const c = this.ctx;
    if (!c) return;
    this.stopAmbience();
    const now = c.currentTime;
    this.ambGain.gain.cancelScheduledValues(now);
    this.ambGain.gain.setValueAtTime(this.ambGain.gain.value, now);
    this.ambGain.gain.linearRampToValueAtTime(this.ambienceOn ? this.ambienceVolume * 0.12 : 0, now + 1.5);
    if (!this.ambienceOn) return;
    switch (this.venue.ambience) {
      case 'study': {
        this.loop('brown', [['lowpass', 380, 0.5]], 0.5);
        // A fire somewhere behind you: sparse soft crackles.
        this.ambTimer = window.setInterval(() => {
          if (Math.random() < 0.45) this.crackle();
        }, 420);
        break;
      }
      case 'majlis': {
        this.loop('brown', [['lowpass', 300, 0.5]], 0.45);
        // A courtyard fountain beyond the arches.
        const water = this.loop('pink', [['bandpass', 1400, 0.6], ['lowpass', 4200, 0.5]], 0.32);
        const lfo = c.createOscillator(); lfo.frequency.value = 0.13;
        const depth = c.createGain(); depth.gain.value = 0.1;
        lfo.connect(depth).connect(water.gain); lfo.start();
        this.ambNodes.push(lfo, depth);
        break;
      }
      case 'hall': {
        this.loop('brown', [['lowpass', 180, 0.7]], 0.7);
        this.loop('pink', [['bandpass', 520, 0.4]], 0.05);
        break;
      }
      case 'club': {
        // Library club, long sessions: a warm room tone and soft rain heard through glass.
        // No broadband hiss: the rain is band-limited (300 Hz - 1.8 kHz), quieter, and swells
        // slowly like real gusts instead of sitting as a steady noise floor.
        this.loop('brown', [['lowpass', 260, 0.5]], 0.34);
        const rain = this.loop('pink', [['highpass', 300, 0.5], ['lowpass', 1800, 0.4], ['lowpass', 2200, 0.3]], 0.11);
        const lfo = c.createOscillator(); lfo.frequency.value = 0.045;
        const depth = c.createGain(); depth.gain.value = 0.035;
        lfo.connect(depth).connect(rain.gain); lfo.start();
        this.ambNodes.push(lfo, depth);
        // An occasional soft drip on the sill, low and rounded.
        this.ambTimer = window.setInterval(() => { if (Math.random() < 0.18) this.drop(); }, 380);
        break;
      }
    }
  }

  private crackle(): void {
    const c = this.ctx!;
    const t = c.currentTime + Math.random() * 0.3;
    const n = c.createBufferSource(); n.buffer = this.noiseBuf!;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900 + Math.random() * 1500; f.Q.value = 1.6;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08 + Math.random() * 0.16, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.01 + Math.random() * 0.03);
    n.connect(f).connect(g).connect(this.ambGain);
    n.start(t, Math.random()); n.stop(t + 0.06);
  }

  private drop(): void {
    const c = this.ctx!;
    const t = c.currentTime + Math.random() * 0.2;
    const o = c.createOscillator(); o.type = 'sine';
    const f = 700 + Math.random() * 900;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.05);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.014, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(this.ambGain);
    o.start(t); o.stop(t + 0.08);
  }
}
