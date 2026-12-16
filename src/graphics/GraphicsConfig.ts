export type GraphicsQuality = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA' | 'MOBILE_LOW' | 'MOBILE_MEDIUM' | 'MOBILE_HIGH';

export interface QualityPreset {
  label: GraphicsQuality;
  pixelRatioCap: number;
  shadowMapSize: number;
  shadowRange: number;
  shadowsEnabled: boolean;
  anisotropy: number;
  msaaSamples: number;
  nightLampCount: number;
  useEnvReflections: boolean;
  useClouds: boolean;
  useBloom: boolean;
  useAO: boolean;
  districtViewDistance: number;
  fogDensityScale: number;
  trafficCount: number;
  pedestrianCount: number;
}

export interface GraphicsExtraOptions {
  adaptiveRes: boolean;
  motionBlur: boolean;
  depthOfField: boolean;
}

export const QUALITY_PRESETS: Record<GraphicsQuality, QualityPreset> = {
  MOBILE_LOW: {
    label: 'MOBILE_LOW', pixelRatioCap: 0.85, shadowMapSize: 512, shadowRange: 45,
    shadowsEnabled: false, anisotropy: 1, msaaSamples: 0, nightLampCount: 0,
    useEnvReflections: false, useClouds: false, useBloom: false, useAO: false,
    districtViewDistance: 700, fogDensityScale: 2, trafficCount: 6, pedestrianCount: 8,
  },
  MOBILE_MEDIUM: {
    label: 'MOBILE_MEDIUM', pixelRatioCap: 1, shadowMapSize: 512, shadowRange: 60,
    shadowsEnabled: false, anisotropy: 1, msaaSamples: 0, nightLampCount: 1,
    useEnvReflections: false, useClouds: false, useBloom: false, useAO: false,
    districtViewDistance: 950, fogDensityScale: 1.6, trafficCount: 10, pedestrianCount: 12,
  },
  MOBILE_HIGH: {
    label: 'MOBILE_HIGH', pixelRatioCap: 1.2, shadowMapSize: 1024, shadowRange: 75,
    shadowsEnabled: true, anisotropy: 2, msaaSamples: 0, nightLampCount: 2,
    useEnvReflections: false, useClouds: true, useBloom: false, useAO: false,
    districtViewDistance: 1200, fogDensityScale: 1.3, trafficCount: 14, pedestrianCount: 18,
  },
  LOW: {
    label: 'LOW',
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    shadowRange: 85,
    shadowsEnabled: true,
    anisotropy: 2,
    msaaSamples: 0,
    nightLampCount: 2,
    useEnvReflections: false,
    useClouds: false,
    useBloom: false,
    useAO: false,
    districtViewDistance: 1800,
    fogDensityScale: 1.18,
    trafficCount: 16,
    pedestrianCount: 18,
  },
  MEDIUM: {
    label: 'MEDIUM',
    pixelRatioCap: 1.15,
    shadowMapSize: 1024,
    shadowRange: 115,
    shadowsEnabled: true,
    anisotropy: 4,
    msaaSamples: 2,
    nightLampCount: 4,
    useEnvReflections: true,
    useClouds: true,
    useBloom: false,
    useAO: false,
    districtViewDistance: 2400,
    fogDensityScale: 1.0,
    trafficCount: 28,
    pedestrianCount: 32,
  },
  HIGH: {
    label: 'HIGH',
    pixelRatioCap: 1.25,
    shadowMapSize: 2048,
    shadowRange: 145,
    shadowsEnabled: true,
    anisotropy: 8,
    msaaSamples: 4,
    nightLampCount: 6,
    useEnvReflections: true,
    useClouds: true,
    useBloom: true,
    useAO: false,
    districtViewDistance: 3200,
    fogDensityScale: 0.9,
    trafficCount: 40,
    pedestrianCount: 46,
  },
  ULTRA: {
    label: 'ULTRA',
    pixelRatioCap: 1.5,
    shadowMapSize: 2048,
    shadowRange: 170,
    shadowsEnabled: true,
    anisotropy: 16,
    msaaSamples: 4,
    nightLampCount: 8,
    useEnvReflections: true,
    useClouds: true,
    useBloom: true,
    useAO: true,
    districtViewDistance: 3800,
    fogDensityScale: 0.8,
    trafficCount: 48,
    pedestrianCount: 56,
  },
};

const STORAGE_KEY_QUALITY = 'rajkot3d_quality';
const STORAGE_KEY_SENS = 'rajkot3d_mouse_sens';
const STORAGE_KEY_EXTRA = 'rajkot3d_gfx_extra';
const STORAGE_KEY_DENSITY = 'rajkot3d_density';

export interface SimulationDensity {
  pedestrian: number;
  traffic: number;
}

export function loadSavedDensity(): SimulationDensity {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DENSITY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SimulationDensity>;
      return {
        pedestrian: Math.max(0.25, Math.min(1.5, p.pedestrian ?? 1.0)),
        traffic: Math.max(0.25, Math.min(1.5, p.traffic ?? 1.0)),
      };
    }
  } catch {
    // ignore
  }
  return { pedestrian: 1.0, traffic: 1.0 };
}

export function saveDensity(d: SimulationDensity): void {
  try {
    localStorage.setItem(STORAGE_KEY_DENSITY, JSON.stringify(d));
  } catch {
    // ignore
  }
}

export function loadSavedQuality(): GraphicsQuality {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_QUALITY);
    if (raw === 'LOW' || raw === 'MEDIUM' || raw === 'HIGH' || raw === 'ULTRA') {
      return raw;
    }
  } catch {
    // ignore storage restrictions
  }
  return 'HIGH';
}

export function saveQuality(q: GraphicsQuality): void {
  try {
    localStorage.setItem(STORAGE_KEY_QUALITY, q);
  } catch {
    // ignore
  }
}

export function loadSavedExtraOptions(): GraphicsExtraOptions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EXTRA);
    if (raw) {
      const p = JSON.parse(raw) as Partial<GraphicsExtraOptions>;
      return {
        adaptiveRes: p.adaptiveRes ?? true,
        motionBlur: Boolean(p.motionBlur),
        depthOfField: Boolean(p.depthOfField),
      };
    }
  } catch {
    // ignore
  }
  return { adaptiveRes: true, motionBlur: false, depthOfField: false };
}

export function saveExtraOptions(opts: GraphicsExtraOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY_EXTRA, JSON.stringify(opts));
  } catch {
    // ignore
  }
}

export function loadSavedSensitivity(): number {
  try {
    const raw = parseFloat(localStorage.getItem(STORAGE_KEY_SENS) || '');
    if (Number.isFinite(raw) && raw >= 0.25 && raw <= 3.0) return raw;
  } catch {
    // ignore
  }
  return 1.0;
}

export function saveSensitivity(s: number): void {
  try {
    localStorage.setItem(STORAGE_KEY_SENS, s.toFixed(2));
  } catch {
    // ignore
  }
}
