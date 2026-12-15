import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';

export type WeatherType = 'clear' | 'overcast' | 'rain' | 'thunderstorm';

const WEATHER_ORDER: WeatherType[] = ['clear', 'overcast', 'rain', 'thunderstorm'];

const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Clear Sky',
  overcast: 'Monsoon Clouds',
  rain: 'Monsoon Rain',
  thunderstorm: 'Thunderstorm',
};

export class WeatherSystem {
  private readonly scene: THREE.Scene;
  private readonly sound: SoundEngine;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly dropCount = 950;
  private readonly boxSize = 58;
  private readonly boxHeight = 26;
  private readonly offsets: Float32Array;
  private readonly speeds: Float32Array;

  public current: WeatherType = 'clear';
  public autoCycle = true;
  public rainIntensity = 0; // 0..1 smooth rainfall amount
  public cloudCover = 0; // 0..1 overcast sky darkness
  public wetness = 0; // 0..1 road dampness (lingers briefly after rain)
  public lightningFlash = 0; // 0..1 brief thunderstorm flash

  private nextWeatherTimer = 95;
  private thunderTimer = 11;
  private pendingThunderDelay = -1;

  constructor(scene: THREE.Scene, sound: SoundEngine) {
    this.scene = scene;
    this.sound = sound;

    this.offsets = new Float32Array(this.dropCount * 3);
    this.speeds = new Float32Array(this.dropCount);
    const positions = new Float32Array(this.dropCount * 6);

    for (let i = 0; i < this.dropCount; i++) {
      this.offsets[i * 3] = (Math.random() - 0.5) * this.boxSize;
      this.offsets[i * 3 + 1] = Math.random() * this.boxHeight;
      this.offsets[i * 3 + 2] = (Math.random() - 0.5) * this.boxSize;
      this.speeds[i] = 19 + Math.random() * 9;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcbe4ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });

    this.rainLines = new THREE.LineSegments(geo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);
  }

  public getLabel(): string {
    return WEATHER_LABELS[this.current];
  }

  public setWeather(w: WeatherType): void {
    this.current = w;
    this.nextWeatherTimer = 110;
    if (w === 'thunderstorm') {
      this.thunderTimer = 3.5;
    }
  }

  public cycleWeather(): { type: WeatherType; label: string } {
    const idx = WEATHER_ORDER.indexOf(this.current);
    const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    this.setWeather(next);
    return { type: next, label: WEATHER_LABELS[next] };
  }

  public update(dt: number, focusX: number, focusZ: number, nightFactor: number): void {
    if (this.autoCycle) {
      this.nextWeatherTimer -= dt;
      if (this.nextWeatherTimer <= 0) {
        // Weighted Rajkot weather transitions
        const roll = Math.random();
        const next: WeatherType =
          roll < 0.45 ? 'clear' : roll < 0.68 ? 'overcast' : roll < 0.88 ? 'rain' : 'thunderstorm';
        this.setWeather(next);
      }
    }

    const targetRain =
      this.current === 'thunderstorm' ? 1.0 : this.current === 'rain' ? 0.68 : 0.0;
    const targetCloud =
      this.current === 'thunderstorm'
        ? 1.0
        : this.current === 'rain'
          ? 0.86
          : this.current === 'overcast'
            ? 0.62
            : 0.0;

    const rate = 1 - Math.exp(-0.75 * dt);
    this.rainIntensity += (targetRain - this.rainIntensity) * rate;
    this.cloudCover += (targetCloud - this.cloudCover) * rate;

    // Road puddles build up during rain and dry gradually when clear
    const wetTarget = this.rainIntensity > 0.15 ? Math.min(1, this.rainIntensity * 1.15) : 0;
    const wetRate = wetTarget > this.wetness ? 0.25 : 0.05;
    this.wetness += (wetTarget - this.wetness) * Math.min(1, wetRate * dt);

    // Lightning & Thunder during thunderstorms
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.8);
    if (this.current === 'thunderstorm') {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.thunderTimer = 8 + Math.random() * 11;
        this.lightningFlash = 0.85 + Math.random() * 0.15;
        this.pendingThunderDelay = 0.45 + Math.random() * 0.85;
      }
    }
    if (this.pendingThunderDelay > 0) {
      this.pendingThunderDelay -= dt;
      if (this.pendingThunderDelay <= 0) {
        this.sound.playThunder(0.9);
      }
    }

    // Update falling raindrop streaks around focusX, focusZ
    if (this.rainIntensity < 0.02) {
      this.rainLines.visible = false;
      return;
    }

    this.rainLines.visible = true;
    const activeDrops = Math.max(80, Math.floor(this.dropCount * this.rainIntensity));
    const posAttr = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const windX = this.current === 'thunderstorm' ? 3.2 : 1.4;
    const streakLen = this.current === 'thunderstorm' ? 0.95 : 0.68;

    for (let i = 0; i < this.dropCount; i++) {
      if (i >= activeDrops) {
        arr[i * 6 + 1] = -50;
        arr[i * 6 + 4] = -50;
        continue;
      }
      const sp = this.speeds[i] * (0.8 + this.rainIntensity * 0.35);
      let ox = this.offsets[i * 3] + windX * dt;
      let oy = this.offsets[i * 3 + 1] - sp * dt;
      const oz = this.offsets[i * 3 + 2];

      if (oy < 0) {
        oy += this.boxHeight;
        ox = (Math.random() - 0.5) * this.boxSize;
      }
      if (ox > this.boxSize * 0.5) ox -= this.boxSize;

      this.offsets[i * 3] = ox;
      this.offsets[i * 3 + 1] = oy;

      const wx = focusX + ox;
      const wz = focusZ + oz;

      const j = i * 6;
      arr[j] = wx;
      arr[j + 1] = oy;
      arr[j + 2] = wz;
      arr[j + 3] = wx - windX * 0.035;
      arr[j + 4] = oy + streakLen;
      arr[j + 5] = wz;
    }

    posAttr.needsUpdate = true;
    this.rainMat.opacity = Math.min(0.62, this.rainIntensity * (0.48 - nightFactor * 0.14));
  }
}
