import type { VehicleKind } from '../types/world';

export type EngineAudioProfile = 'car' | 'sport' | 'suv' | 'scooter' | 'motorcycle' | 'autorickshaw' | 'bus' | 'truck';

export interface AudioVolumes {
  master: number;
  music: number;
  engines: number;
  crowd: number;
  weather: number;
}

const STORAGE_KEY_AUDIO = 'rajkot3d_audio_vols';

export function loadSavedAudioVolumes(): AudioVolumes {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AUDIO);
    if (raw) {
      const p = JSON.parse(raw) as Partial<AudioVolumes>;
      return {
        master: Math.max(0, Math.min(1, p.master ?? 0.85)),
        music: Math.max(0, Math.min(1, p.music ?? 0.52)),
        engines: Math.max(0, Math.min(1, p.engines ?? 0.85)),
        crowd: Math.max(0, Math.min(1, p.crowd ?? 0.85)),
        weather: Math.max(0, Math.min(1, p.weather ?? 0.85)),
      };
    }
  } catch {
    // ignore
  }
  return { master: 0.85, music: 0.52, engines: 0.85, crowd: 0.85, weather: 0.85 };
}

export function saveAudioVolumes(v: AudioVolumes): void {
  try {
    localStorage.setItem(STORAGE_KEY_AUDIO, JSON.stringify(v));
  } catch {
    // ignore
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private musicBusGain: GainNode | null = null;
  private crowdBusGain: GainNode | null = null;
  private weatherBusGain: GainNode | null = null;
  private menuMusicMixGain: GainNode | null = null;
  private menuMusicActive = false;
  private menuNoteTimer = 0.2;
  private menuNoteIndex = 0;
  private noiseBuffer: AudioBuffer | null = null;

  private volumes: AudioVolumes = loadSavedAudioVolumes();

  // Continuous engine synthesizer nodes
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;

  // Ambient city, wind & rain synthesizer nodes
  private ambienceGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private chirpCooldown = 3.5;
  private hornCooldown = 0;
  private lastSkid = -1;
  private lastSiren = -1;
  private sirenToggle = false;

  private muted = false;
  private unlocked = false;

  constructor() {
    const unlock = () => this.ensureUnlocked();
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('mousedown', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { passive: true });
  }

  public getVolumes(): AudioVolumes {
    return { ...this.volumes };
  }

  public setVolumes(next: Partial<AudioVolumes>): AudioVolumes {
    this.volumes = {
      master: Math.max(0, Math.min(1, next.master ?? this.volumes.master)),
      music: Math.max(0, Math.min(1, next.music ?? this.volumes.music)),
      engines: Math.max(0, Math.min(1, next.engines ?? this.volumes.engines)),
      crowd: Math.max(0, Math.min(1, next.crowd ?? this.volumes.crowd)),
      weather: Math.max(0, Math.min(1, next.weather ?? this.volumes.weather)),
    };
    saveAudioVolumes(this.volumes);
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain?.gain.setTargetAtTime(this.muted ? 0 : 0.52 * this.volumes.master, now, 0.04);
      this.musicBusGain?.gain.setTargetAtTime(this.volumes.music, now, 0.04);
      this.engineBusGain?.gain.setTargetAtTime(this.volumes.engines, now, 0.04);
      this.crowdBusGain?.gain.setTargetAtTime(this.volumes.crowd, now, 0.04);
      this.weatherBusGain?.gain.setTargetAtTime(this.volumes.weather, now, 0.04);
    }
    return this.getVolumes();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.52 * this.volumes.master, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public ensureUnlocked(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.52 * this.volumes.master;
      this.masterGain.connect(ctx.destination);

      this.engineBusGain = ctx.createGain();
      this.engineBusGain.gain.value = this.volumes.engines;
      this.engineBusGain.connect(this.masterGain);

      this.musicBusGain = ctx.createGain();
      this.musicBusGain.gain.value = this.volumes.music;
      this.musicBusGain.connect(this.masterGain);

      this.menuMusicMixGain = ctx.createGain();
      this.menuMusicMixGain.gain.value = this.menuMusicActive ? 1 : 0;
      this.menuMusicMixGain.connect(this.musicBusGain);

      // Warm ambient pad drone for Main Menu
      [146.83, 220.0, 293.66].forEach((freq, idx) => {
        const padOsc = ctx.createOscillator();
        const padFilter = ctx.createBiquadFilter();
        const padGain = ctx.createGain();
        padOsc.type = idx === 1 ? 'triangle' : 'sine';
        padOsc.frequency.value = freq;
        padFilter.type = 'lowpass';
        padFilter.frequency.value = 540;
        padGain.gain.value = idx === 0 ? 0.055 : 0.028;
        padOsc.connect(padFilter);
        padFilter.connect(padGain);
        padGain.connect(this.menuMusicMixGain!);
        padOsc.start();
      });

      this.crowdBusGain = ctx.createGain();
      this.crowdBusGain.gain.value = this.volumes.crowd;
      this.crowdBusGain.connect(this.masterGain);

      this.weatherBusGain = ctx.createGain();
      this.weatherBusGain.gain.value = this.volumes.weather;
      this.weatherBusGain.connect(this.masterGain);

      // Reusable 0.5s white noise buffer for footsteps, gravel & impacts
      const len = Math.floor(ctx.sampleRate * 0.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Engine synth graph
      this.engineOsc1 = ctx.createOscillator();
      this.engineOsc2 = ctx.createOscillator();
      this.engineFilter = ctx.createBiquadFilter();
      this.engineGain = ctx.createGain();

      this.engineOsc1.type = 'sawtooth';
      this.engineOsc2.type = 'triangle';
      this.engineOsc1.frequency.value = 55;
      this.engineOsc2.frequency.value = 110;

      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 220;
      this.engineFilter.Q.value = 2.4;

      this.engineGain.gain.value = 0.0;

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.engineBusGain);

      this.engineOsc1.start();
      this.engineOsc2.start();

      // Looped 2s pink-tinted city ambience, wind & rain noise buffer
      const loopLen = Math.floor(ctx.sampleRate * 2.0);
      const loopBuf = ctx.createBuffer(1, loopLen, ctx.sampleRate);
      const loopData = loopBuf.getChannelData(0);
      let pink = 0;
      for (let i = 0; i < loopLen; i++) {
        pink = pink * 0.94 + (Math.random() * 2 - 1) * 0.25;
        loopData[i] = Math.max(-1, Math.min(1, pink));
      }

      const citySrc = ctx.createBufferSource();
      citySrc.buffer = loopBuf;
      citySrc.loop = true;
      const cityFilter = ctx.createBiquadFilter();
      cityFilter.type = 'lowpass';
      cityFilter.frequency.value = 380;
      this.ambienceGain = ctx.createGain();
      this.ambienceGain.gain.value = 0;
      citySrc.connect(cityFilter);
      cityFilter.connect(this.ambienceGain);
      this.ambienceGain.connect(this.crowdBusGain);
      citySrc.start();

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = loopBuf;
      windSrc.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 280;
      this.windFilter.Q.value = 1.2;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.weatherBusGain);
      windSrc.start();

      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = loopBuf;
      rainSrc.loop = true;
      this.rainFilter = ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.frequency.value = 1650;
      this.rainFilter.Q.value = 0.7;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.weatherBusGain);
      rainSrc.start();

      this.unlocked = true;
    } catch {
      // Audio unavailable
    }
  }

  private routeToBus(node: AudioNode, bus: GainNode, pan = 0): void {
    if (this.ctx && typeof this.ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.02) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(panner);
      panner.connect(bus);
    } else {
      node.connect(bus);
    }
  }

  public playFootstep(intensity = 1.0, crouched = false): void {
    if (!this.ctx || !this.crowdBusGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state === 'suspended') return;

    const now = this.ctx.currentTime;
    const vol = (crouched ? 0.05 : 0.14) * intensity;

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(crouched ? 85 : 105, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.075);
    oscGain.gain.setValueAtTime(vol, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(oscGain);
    oscGain.connect(this.crowdBusGain);
    osc.start(now);
    osc.stop(now + 0.09);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1200 + Math.random() * 400;
    bp.Q.value = 1.2;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(vol * 0.45, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.crowdBusGain);
    src.start(now);
    src.stop(now + 0.06);
  }

  public playPositionalNoiseTick(pan: number, vol = 0.04): void {
    if (!this.ctx || !this.crowdBusGain || !this.noiseBuffer || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 950 + Math.random() * 350;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(bp);
    bp.connect(g);
    this.routeToBus(g, this.crowdBusGain, pan);
    src.start(now);
    src.stop(now + 0.065);
  }

  public playVoiceChirp(female: boolean, pan = 0, vol = 0.07): void {
    if (!this.ctx || !this.crowdBusGain || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const base = female ? 215 + Math.random() * 40 : 128 + Math.random() * 25;
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(base * (i === 0 ? 1 : 1.12), t);
      osc.frequency.exponentialRampToValueAtTime(base * (i === 0 ? 1.16 : 0.94), t + 0.09);
      bp.type = 'bandpass';
      bp.frequency.value = female ? 720 : 520;
      bp.Q.value = 1.6;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(bp);
      bp.connect(g);
      this.routeToBus(g, this.crowdBusGain, pan);
      osc.start(t);
      osc.stop(t + 0.11);
    }
  }

  public playJump(): void {
    if (!this.ctx || !this.crowdBusGain || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(185, now + 0.09);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.crowdBusGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playCollision(impactSpeed: number): void {
    if (!this.ctx || !this.engineBusGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state === 'suspended' || impactSpeed < 2.2) return;

    const now = this.ctx.currentTime;
    const amp = Math.min(0.45, impactSpeed * 0.025);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    lp.frequency.exponentialRampToValueAtTime(85, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(amp, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.engineBusGain);
    src.start(now);
    src.stop(now + 0.25);
  }

  public updateEngine(
    activeKind: EngineAudioProfile | VehicleKind | null,
    speedKmh: number,
    throttle: number,
    gearboxRpm?: number
  ): void {
    if (!this.ctx || !this.engineGain || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!activeKind || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const gearSpan = activeKind === 'bus' || activeKind === 'truck' ? 18 : activeKind === 'car' || activeKind === 'sport' || activeKind === 'suv' ? 32 : 26;
    const gearSpeed = (speedKmh % gearSpan) / gearSpan;
    const rpmNorm = gearboxRpm ?? Math.min(
      1,
      0.18 + gearSpeed * 0.62 + Math.abs(throttle) * 0.22 + Math.min(0.25, speedKmh / 240)
    );

    let baseFreq = 46;
    let harmonicRatio = 2.0;
    let filterCutoff = 260;
    let gainVal = 0.14;
    let range = 82;

    if (activeKind === 'sport') {
      baseFreq = 58; harmonicRatio = 2.0; filterCutoff = 380; gainVal = 0.16; range = 110;
    } else if (activeKind === 'suv') {
      baseFreq = 38; harmonicRatio = 1.5; filterCutoff = 240; gainVal = 0.17; range = 66;
    } else if (activeKind === 'scooter') {
      baseFreq = 82; harmonicRatio = 2.0; filterCutoff = 460; gainVal = 0.12; range = 92;
    } else if (activeKind === 'motorcycle') {
      baseFreq = 64; harmonicRatio = 1.5; filterCutoff = 420; gainVal = 0.16; range = 118;
    } else if (activeKind === 'autorickshaw') {
      baseFreq = 38; harmonicRatio = 2.5; filterCutoff = 340; gainVal = 0.17; range = 76;
    } else if (activeKind === 'bus') {
      baseFreq = 30; harmonicRatio = 1.5; filterCutoff = 210; gainVal = 0.19; range = 48;
    } else if (activeKind === 'truck') {
      baseFreq = 27; harmonicRatio = 1.33; filterCutoff = 195; gainVal = 0.20; range = 44;
    }

    const freq = baseFreq + rpmNorm * range;
    this.engineOsc1.frequency.setTargetAtTime(freq, now, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(freq * harmonicRatio, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff + rpmNorm * 680, now, 0.06);
    this.engineGain.gain.setTargetAtTime(gainVal + Math.abs(throttle) * 0.05, now, 0.06);
  }

  public playSirenPulse(isAmbulance = false): void {
    if (!this.ctx || !this.engineBusGain || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    if (now - this.lastSiren < 0.42) return;
    this.lastSiren = now;
    this.sirenToggle = !this.sirenToggle;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    const f = isAmbulance ? (this.sirenToggle ? 690 : 520) : (this.sirenToggle ? 880 : 620);
    osc.frequency.setValueAtTime(f, now);
    lp.frequency.value = f * 1.4;
    lp.Q.value = 1.8;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.03);
    g.gain.setValueAtTime(0.05, now + 0.34);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.40);
    osc.connect(lp); lp.connect(g); g.connect(this.engineBusGain);
    osc.start(now); osc.stop(now + 0.41);
  }

  public playHorn(kind: EngineAudioProfile | VehicleKind | 'ai_bus' = 'car', volumeScale = 1.0, pan = 0): void {
    if (!this.ctx || !this.engineBusGain || this.muted || this.ctx.state === 'suspended') return;
    if (this.hornCooldown > 0 && volumeScale >= 0.8) return;
    if (volumeScale >= 0.8) this.hornCooldown = 0.25;

    const now = this.ctx.currentTime;
    const freqs =
      kind === 'motorcycle' || kind === 'scooter'
        ? [kind === 'scooter' ? 660 : 590]
        : kind === 'autorickshaw'
          ? [470, 560]
          : kind === 'ai_bus' || kind === 'bus' || kind === 'truck'
            ? (kind === 'truck' ? [185, 232] : [220, 277])
            : [415, 523];
    const dur = kind === 'motorcycle' || kind === 'scooter' ? 0.16 : kind === 'bus' || kind === 'truck' ? 0.36 : 0.28;
    const vol = (kind === 'motorcycle' ? 0.14 : 0.12) * Math.max(0.05, Math.min(1, volumeScale));

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = kind === 'motorcycle' ? 'square' : 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      filter.type = 'bandpass';
      filter.frequency.value = f * 2.1;
      filter.Q.value = 1.4;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.015);
      g.gain.setValueAtTime(vol, now + dur - 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filter);
      filter.connect(g);
      this.routeToBus(g, this.engineBusGain, pan);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  /** Procedural starter motor, ignition and a short rev on engine start. */
  public playEngineStart(kind: EngineAudioProfile | VehicleKind | null = 'car'): void {
    if (!this.ctx || !this.engineBusGain || !this.noiseBuffer || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const crank = this.ctx.createOscillator();
    const crankGain = this.ctx.createGain();
    crank.type = 'square';
    crank.frequency.setValueAtTime(28, now);
    crank.frequency.linearRampToValueAtTime(52, now + 0.34);
    crankGain.gain.setValueAtTime(0.001, now);
    crankGain.gain.linearRampToValueAtTime(0.07, now + 0.04);
    crankGain.gain.setValueAtTime(0.07, now + 0.3);
    crankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    crank.connect(crankGain);
    crankGain.connect(this.engineBusGain);
    crank.start(now);
    crank.stop(now + 0.42);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = kind === 'motorcycle' ? 780 : 460;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now + 0.28);
    g.gain.linearRampToValueAtTime(0.09, now + 0.34);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.engineBusGain);
    src.start(now + 0.28);
    src.stop(now + 0.64);
  }

  /** Winding-down sweep when the ignition is switched off. */
  public playEngineStop(): void {
    if (!this.ctx || !this.engineBusGain || !this.noiseBuffer || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.36);
    g.gain.setValueAtTime(0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(g);
    g.connect(this.engineBusGain);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  /** Spring/damper thump for speed breakers, curbs and hard landings. */
  public playSuspension(intensity = 1): void {
    if (!this.ctx || !this.engineBusGain || !this.noiseBuffer || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.12);
    og.gain.setValueAtTime(Math.min(0.14, 0.05 + intensity * 0.05), now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(og);
    og.connect(this.engineBusGain);
    osc.start(now);
    osc.stop(now + 0.16);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 320;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(Math.min(0.09, intensity * 0.055), now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.engineBusGain);
    src.start(now);
    src.stop(now + 0.12);
  }

  public playGearShift(): void {
    if (!this.ctx || !this.engineBusGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(45, now + 0.08);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain); gain.connect(this.engineBusGain);
    osc.start(now); osc.stop(now + 0.1);
  }

  public playSkid(intensity: number): void {
    if (!this.ctx || !this.engineBusGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSkid < 0.1) return;
    this.lastSkid = now;
    const src = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
    src.buffer = this.noiseBuffer;
    filter.type = 'bandpass'; filter.frequency.value = 1700; filter.Q.value = 2.8;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(Math.min(0.12, intensity * 0.12), now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(filter); filter.connect(gain); gain.connect(this.engineBusGain);
    src.start(now); src.stop(now + 0.14);
  }

  public playDistantHorn(kind: EngineAudioProfile | VehicleKind | 'ai_bus', distanceMeters: number, pan = 0): void {
    const atten = Math.max(0, 1 - distanceMeters / 95);
    if (atten <= 0.06) return;
    this.playHorn(kind, atten * 0.45, pan);
  }

  public playThunder(intensity = 0.8): void {
    if (!this.ctx || !this.weatherBusGain || !this.noiseBuffer || this.muted || this.ctx.state === 'suspended') {
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(160, now);
    lp.frequency.exponentialRampToValueAtTime(52, now + 1.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.32 * intensity, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.1);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.weatherBusGain);
    src.start(now);
    src.stop(now + 2.2);
  }

  public playShopChime(): void {
    if (!this.ctx || !this.crowdBusGain || this.muted || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      g.gain.setValueAtTime(0.001, now + idx * 0.065);
      g.gain.linearRampToValueAtTime(0.14, now + idx * 0.065 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.24);
      osc.connect(g);
      g.connect(this.crowdBusGain!);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.26);
    });
  }

  public updateAmbience(
    dt: number,
    rainIntensity: number,
    nightFactor: number,
    nearbyTrafficCount: number,
    nearbyPedCount = 0,
    playerSpeedKmh = 0
  ): void {
    if (this.hornCooldown > 0) this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    if (!this.ctx || !this.ambienceGain || !this.rainGain || !this.rainFilter || !this.windGain || !this.windFilter) return;

    const now = this.ctx.currentTime;
    if (this.muted) {
      this.ambienceGain.gain.setTargetAtTime(0, now, 0.08);
      this.rainGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    // Traffic + market crowd bed scales naturally with time & street activity
    const trafficBed = 0.035 + Math.min(0.055, nearbyTrafficCount * 0.004) + Math.min(0.04, nearbyPedCount * 0.0025);
    this.ambienceGain.gain.setTargetAtTime(trafficBed * (1 - nightFactor * 0.45), now, 0.2);

    const windVol = Math.min(0.09, 0.014 + rainIntensity * 0.04 + Math.max(0, playerSpeedKmh - 20) * 0.00055);
    this.windGain.gain.setTargetAtTime(windVol, now, 0.25);
    this.windFilter.frequency.setTargetAtTime(240 + Math.min(520, playerSpeedKmh * 3.5), now, 0.25);

    const rVol = rainIntensity > 0.02 ? 0.03 + rainIntensity * 0.22 : 0;
    this.rainGain.gain.setTargetAtTime(rVol, now, 0.2);
    this.rainFilter.frequency.setTargetAtTime(1100 + rainIntensity * 1450, now, 0.2);

    this.chirpCooldown -= dt;
    if (this.chirpCooldown <= 0) {
      this.chirpCooldown = 2.8 + Math.random() * 4.5;
      if (rainIntensity < 0.45 && this.ctx.state === 'running') {
        this.playAmbientCreature(nightFactor > 0.55);
      }
    }
  }

  public setMenuMusicPlaying(active: boolean): void {
    this.menuMusicActive = active;
    if (this.menuMusicMixGain && this.ctx) {
      this.menuMusicMixGain.gain.setTargetAtTime(active ? 1 : 0, this.ctx.currentTime, 0.35);
    }
  }

  public updateMenuMusic(dt: number): void {
    if (!this.menuMusicActive || !this.ctx || !this.menuMusicMixGain || this.muted || this.ctx.state !== 'running') {
      return;
    }
    this.menuNoteTimer -= dt;
    if (this.menuNoteTimer > 0) return;
    this.menuNoteTimer = 1.65;
    // Gentle warm Rajasthani/Gujarati pentatonic dusk motif (D4-F#4-A4-B4-D5-E5)
    const motif = [293.66, 369.99, 440.0, 493.88, 587.33, 493.88, 440.0, 369.99];
    const freq = motif[this.menuNoteIndex % motif.length];
    this.menuNoteIndex++;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    lp.type = 'lowpass';
    lp.frequency.value = 1150;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.menuMusicMixGain);
    osc.start(now);
    osc.stop(now + 1.55);
  }

  private playAmbientCreature(isNight: boolean): void {
    if (!this.ctx || !this.crowdBusGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const pan = (Math.random() - 0.5) * 1.4;
    if (isNight) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(3850, now);
      g.gain.setValueAtTime(0.001, now);
      for (let i = 0; i < 3; i++) {
        g.gain.linearRampToValueAtTime(0.018, now + i * 0.06 + 0.02);
        g.gain.linearRampToValueAtTime(0.001, now + i * 0.06 + 0.05);
      }
      osc.connect(g);
      this.routeToBus(g, this.crowdBusGain, pan);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      osc.type = 'sine';
      const base = 2100 + Math.random() * 700;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.32, now + 0.07);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.022, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(g);
      this.routeToBus(g, this.crowdBusGain, pan);
      osc.start(now);
      osc.stop(now + 0.11);
    }
  }
}
