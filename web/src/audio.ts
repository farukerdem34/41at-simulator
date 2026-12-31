import { AUDIO_BIT } from './wasm/bridge.ts';

function createBitcrusherCurve(bits = 6): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const steps = Math.pow(2, bits) - 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}

export class RetroAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private crusher: WaveShaperNode | null = null;
  private warmthFilter: BiquadFilterNode | null = null;
  private engineSource: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private buffers: Record<string, AudioBuffer> = {};
  private ready = false;
  private retroMode = false;
  private thudPlayingUntil = 0;
  private npcHornPlayingUntil = 0;

  async initAndUnlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Master stage: warm 16-bit DAC filter by default, 6-bit lo-fi crusher in 8-bit retro mode
      this.crusher = this.ctx.createWaveShaper();
      this.crusher.curve = createBitcrusherCurve(6);
      this.crusher.oversample = 'none';

      this.warmthFilter = this.ctx.createBiquadFilter();
      this.warmthFilter.type = 'lowpass';
      this.warmthFilter.frequency.value = this.retroMode ? 5400 : 9200;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;

      this.applyAudioRouting();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.ready) {
      this.ready = true;
      await this.loadAllBuffers();
      this.startEngineLoop();
    }
  }

  setRetroMode(enabled: boolean): void {
    if (this.retroMode === enabled) return;
    this.retroMode = enabled;
    this.applyAudioRouting();
  }

  private applyAudioRouting(): void {
    if (!this.ctx || !this.masterGain || !this.crusher || !this.warmthFilter) return;
    try {
      this.masterGain.disconnect();
    } catch {
      // Ignore if not yet connected
    }
    try {
      this.crusher.disconnect();
    } catch {
      // Ignore if not yet connected
    }
    try {
      this.warmthFilter.disconnect();
    } catch {
      // Ignore if not yet connected
    }

    if (this.retroMode) {
      this.warmthFilter.frequency.value = 5400;
      this.masterGain.connect(this.crusher);
      this.crusher.connect(this.warmthFilter);
      this.warmthFilter.connect(this.ctx.destination);
    } else {
      this.warmthFilter.frequency.value = 9200;
      this.masterGain.connect(this.warmthFilter);
      this.warmthFilter.connect(this.ctx.destination);
    }
  }

  private async loadAllBuffers(): Promise<void> {
    if (!this.ctx) return;
    const files: Array<[string, string]> = [
      ['motor', './sfx/motor.wav'],
      ['akbil', './sfx/akbil_sesi.wav'],
      ['kapi', './sfx/kapi_acilma_kapanma_sesi.wav'],
      ['anons', './sfx/41at_hat_anonsu.wav'],
    ];
    await Promise.all(
      files.map(async ([key, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          if (this.ctx) {
            this.buffers[key] = await this.ctx.decodeAudioData(arr);
          }
        } catch {
          // Non-fatal: continue even if an optional SFX fails to decode
        }
      }),
    );

    this.buffers.horn = this.synthHorn();
    this.buffers.npc_horn = this.synthNpcHorn();
    this.buffers.air_brake = this.synthAirBrake();
    this.buffers.blinker = this.synthBlinker();
    this.buffers.thud = this.synthThud();
  }

  private startEngineLoop(): void {
    if (!this.ctx || !this.masterGain || !this.buffers.motor || this.engineSource) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.motor;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.28;
    src.connect(g);
    g.connect(this.masterGain);
    src.start();
    this.engineSource = src;
    this.engineGain = g;
  }

  update(audioEvents: number, engPitch: number, engVol: number): void {
    if (!this.ctx || !this.ready) return;

    if (this.engineSource && this.engineGain) {
      const pitch = Math.max(0.55, Math.min(2.0, engPitch));
      const vol = Math.max(0.0, Math.min(1.0, engVol));
      this.engineSource.playbackRate.setTargetAtTime(pitch, this.ctx.currentTime, 0.05);
      this.engineGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.05);
    }

    if (audioEvents & AUDIO_BIT.ANONS_ONCE) this.playOneShot('anons', 0.85);
    if (audioEvents & AUDIO_BIT.HORN) this.playOneShot('horn', 0.9);
    if (audioEvents & AUDIO_BIT.AKBIL) this.playOneShot('akbil', 0.95);
    if (audioEvents & AUDIO_BIT.DOOR) this.playOneShot('kapi', 0.85);
    if (audioEvents & AUDIO_BIT.AIR_BRAKE) this.playOneShot('air_brake', 0.65);
    if (audioEvents & AUDIO_BIT.BLINKER) this.playOneShot('blinker', 0.45);
    if (audioEvents & AUDIO_BIT.THUD) {
      const now = performance.now();
      if (now > this.thudPlayingUntil) {
        this.thudPlayingUntil = now + 260;
        this.playOneShot('thud', 0.85);
      }
    }
    if (audioEvents & AUDIO_BIT.NPC_HORN) {
      const now = performance.now();
      if (now > this.npcHornPlayingUntil) {
        this.npcHornPlayingUntil = now + 900;
        this.playOneShot('npc_horn', 0.72);
      }
    }
  }

  private playOneShot(key: string, gainVal = 1.0): void {
    if (!this.ctx || !this.masterGain) return;
    const buf = this.buffers[key];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Real card readers vary slightly per tap; keep the 8-bit character but avoid a metronome feel
    const vary = key === 'akbil';
    if (vary) src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = this.ctx.createGain();
    g.gain.value = vary ? gainVal * (0.88 + Math.random() * 0.12) : gainVal;
    src.connect(g);
    g.connect(this.masterGain);
    src.start();
  }

  private synthHorn(): AudioBuffer {
    const sr = this.ctx!.sampleRate;
    const frames = Math.floor(sr * 0.45);
    const buf = this.ctx!.createBuffer(1, frames, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      let env = 1.0;
      if (t < 0.02) env = t / 0.02;
      else if (t > 0.35) env = Math.max(0, (0.45 - t) / 0.1);
      const sig =
        0.48 * Math.sin(2 * Math.PI * 392.0 * t) +
        0.42 * Math.sin(2 * Math.PI * 493.88 * t) +
        0.10 * Math.sin(2 * Math.PI * 784.0 * t);
      data[i] = sig * env * 0.45;
    }
    return buf;
  }

  private synthNpcHorn(): AudioBuffer {
    const sr = this.ctx!.sampleRate;
    const frames = Math.floor(sr * 0.28);
    const buf = this.ctx!.createBuffer(1, frames, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      let env = 1.0;
      if (t < 0.015) env = t / 0.015;
      else if (t > 0.21) env = Math.max(0, (0.28 - t) / 0.07);
      const sig =
        0.52 * Math.sin(2 * Math.PI * 440.0 * t) +
        0.48 * Math.sin(2 * Math.PI * 554.37 * t);
      data[i] = sig * env * 0.36;
    }
    return buf;
  }

  private synthAirBrake(): AudioBuffer {
    const sr = this.ctx!.sampleRate;
    const frames = Math.floor(sr * 0.36);
    const buf = this.ctx!.createBuffer(1, frames, sr);
    const data = buf.getChannelData(0);
    let rng = 0x13579bdf;
    let lp = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      const white = ((rng >>> 16) - 32768) / 32768;
      lp = lp * 0.55 + white * 0.45;
      const hp = white - lp * 0.65;
      const env = t < 0.015 ? t / 0.015 : Math.exp(-(t - 0.015) * 9.5);
      data[i] = hp * env * 0.32;
    }
    return buf;
  }

  private synthBlinker(): AudioBuffer {
    const sr = this.ctx!.sampleRate;
    const frames = Math.floor(sr * 0.055);
    const buf = this.ctx!.createBuffer(1, frames, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 95.0);
      const sig =
        Math.sin(2 * Math.PI * 1350 * t) * 0.7 + Math.sin(2 * Math.PI * 680 * t) * 0.3;
      data[i] = sig * env * 0.28;
    }
    return buf;
  }

  private synthThud(): AudioBuffer {
    const sr = this.ctx!.sampleRate;
    const frames = Math.floor(sr * 0.25);
    const buf = this.ctx!.createBuffer(1, frames, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      const freq = Math.max(38.0, 82.0 - t * 140.0);
      const env = Math.exp(-t * 14.0);
      data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.55;
    }
    return buf;
  }
}
