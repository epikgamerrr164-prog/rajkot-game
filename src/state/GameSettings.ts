import type { GraphicsQuality } from '../graphics/GraphicsConfig';

export type ShadowQualityOption = 'off' | 'low' | 'medium' | 'high';
export type TextureQualityOption = 'low' | 'medium' | 'high' | 'ultra';
export type DensityOption = 'low' | 'medium' | 'high';
export type GameLanguage = 'en' | 'en_gu';

export type BindableAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'sprint'
  | 'crouch'
  | 'jump'
  | 'interact'
  | 'shop'
  | 'talk'
  | 'horn'
  | 'camera'
  | 'map'
  | 'missions'
  | 'wardrobe'
  | 'debug';

export type KeyBindings = Record<BindableAction, string>;

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'KeyX',
  jump: 'Space',
  interact: 'KeyF',
  shop: 'KeyB',
  talk: 'KeyQ',
  horn: 'KeyH',
  camera: 'KeyV',
  map: 'KeyM',
  missions: 'KeyJ',
  wardrobe: 'KeyK',
  debug: 'F3',
};

export const ACTION_LABELS: Record<BindableAction, { en: string; gu: string }> = {
  forward: { en: 'Move / Accelerate', gu: 'આગળ / એક્સિલરેટ' },
  backward: { en: 'Back / Brake / Reverse', gu: 'પાછળ / બ્રેક / રિવર્સ' },
  left: { en: 'Steer / Strafe Left', gu: 'ડાબી બાજુ' },
  right: { en: 'Steer / Strafe Right', gu: 'જમણી બાજુ' },
  sprint: { en: 'Sprint', gu: 'દોડવું' },
  crouch: { en: 'Crouch', gu: 'બેસવું (ક્રાઉચ)' },
  jump: { en: 'Jump / Handbrake', gu: 'કૂદવું / હેન્ડબ્રેક' },
  interact: { en: 'Enter / Exit Vehicle', gu: 'વાહનમાં બેસો / ઉતરો' },
  shop: { en: 'Open Shop / Stalls', gu: 'દુકાન ખોલો' },
  talk: { en: 'Greet / Talk NPC', gu: 'વાતચીત કરો' },
  horn: { en: 'Vehicle Horn', gu: 'હોર્ન વગાડો' },
  camera: { en: 'Switch Camera (1st/3rd)', gu: 'કેમેરા બદલો' },
  map: { en: 'Full City Map', gu: 'શહેરનો નકશો' },
  missions: { en: 'Missions Journal', gu: 'મિશન યાદી' },
  wardrobe: { en: 'Character & Outfit', gu: 'પાત્ર અને પોશાક' },
  debug: { en: 'Developer Debug HUD', gu: 'ડેવલપર માહિતી' },
};

export interface GraphicsSettingsState {
  preset: GraphicsQuality;
  renderScale: number;
  adaptiveRes: boolean;
  shadowQuality: ShadowQualityOption;
  textureQuality: TextureQualityOption;
  antiAliasing: boolean;
  renderDistance: number;
  reflections: boolean;
  ambientOcclusion: boolean;
  trafficDensity: DensityOption;
  pedestrianDensity: DensityOption;
}

export interface AudioSettingsState {
  master: number;
  music: number;
  engines: number;
  crowd: number;
  weather: number;
}

export interface ControlsSettingsState {
  bindings: KeyBindings;
  mouseSensitivity: number;
  cameraSensitivity: number;
  invertMouseY: boolean;
  controllerEnabled: boolean;
}

export interface PersistedGameSettings {
  version: 2;
  language: GameLanguage;
  graphics: GraphicsSettingsState;
  audio: AudioSettingsState;
  controls: ControlsSettingsState;
}

const SETTINGS_KEY = 'rajkot_game_settings_v2';

export function presetToGraphicsDefaults(preset: GraphicsQuality): GraphicsSettingsState {
  switch (preset) {
    case 'LOW':
      return {
        preset: 'LOW',
        renderScale: 0.8,
        adaptiveRes: true,
        shadowQuality: 'off',
        textureQuality: 'low',
        antiAliasing: false,
        renderDistance: 200,
        reflections: false,
        ambientOcclusion: false,
        trafficDensity: 'low',
        pedestrianDensity: 'low',
      };
    case 'MEDIUM':
      return {
        preset: 'MEDIUM',
        renderScale: 1.0,
        adaptiveRes: true,
        shadowQuality: 'low',
        textureQuality: 'medium',
        antiAliasing: false,
        renderDistance: 270,
        reflections: true,
        ambientOcclusion: false,
        trafficDensity: 'medium',
        pedestrianDensity: 'medium',
      };
    case 'ULTRA':
      return {
        preset: 'ULTRA',
        renderScale: 1.15,
        adaptiveRes: false,
        shadowQuality: 'high',
        textureQuality: 'ultra',
        antiAliasing: true,
        renderDistance: 440,
        reflections: true,
        ambientOcclusion: true,
        trafficDensity: 'high',
        pedestrianDensity: 'high',
      };
    case 'HIGH':
    default:
      return {
        preset: 'HIGH',
        renderScale: 1.0,
        adaptiveRes: true,
        shadowQuality: 'medium',
        textureQuality: 'high',
        antiAliasing: true,
        renderDistance: 340,
        reflections: true,
        ambientOcclusion: false,
        trafficDensity: 'high',
        pedestrianDensity: 'high',
      };
  }
}

export function getDefaultGameSettings(): PersistedGameSettings {
  return {
    version: 2,
    language: 'en_gu',
    graphics: presetToGraphicsDefaults('HIGH'),
    audio: {
      master: 0.72,
      music: 0.52,
      engines: 0.85,
      crowd: 0.75,
      weather: 0.8,
    },
    controls: {
      bindings: { ...DEFAULT_KEY_BINDINGS },
      mouseSensitivity: 1.0,
      cameraSensitivity: 1.0,
      invertMouseY: false,
      controllerEnabled: true,
    },
  };
}

export function loadGameSettings(): PersistedGameSettings {
  const def = getDefaultGameSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PersistedGameSettings>;
    return {
      version: 2,
      language: parsed.language === 'en' ? 'en' : 'en_gu',
      graphics: { ...def.graphics, ...(parsed.graphics ?? {}) },
      audio: { ...def.audio, ...(parsed.audio ?? {}) },
      controls: {
        ...def.controls,
        ...(parsed.controls ?? {}),
        bindings: {
          ...def.controls.bindings,
          ...(parsed.controls?.bindings ?? {}),
        },
      },
    };
  } catch {
    return def;
  }
}

export function saveGameSettings(settings: PersistedGameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'Space') return 'SPACE';
  if (code === 'ArrowUp') return 'UP';
  if (code === 'ArrowDown') return 'DOWN';
  if (code === 'ArrowLeft') return 'LEFT';
  if (code === 'ArrowRight') return 'RIGHT';
  return code.toUpperCase();
}
